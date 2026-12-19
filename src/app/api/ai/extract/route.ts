import { NextRequest } from 'next/server';
import type { Part } from '@google-cloud/vertexai';
import { getAuthedUser, assertOrgRole } from '@/utils/supabase/auth';
import { logError } from '@/utils/log';
import { ExpectedActionError } from '@/utils/errors';
import { recordAuditEvent } from '@/utils/supabase/audit';
import { getGenerativeModel } from '@/lib/ai/gemini';
import { MODEL_NAME } from '@/lib/ai/model';
import { buildExtractionPrompt } from '@/lib/ai/extractPrompt';
import { ExtractionResponseSchema, ExtractionResponseVertexSchema } from '@/lib/ai/extractSchema';
import { sanitizeUploadedImage } from '@/utils/uploadSecurity';
import type { FormItem, PromptCandidate } from '@/lib/ai/extractPrompt';
import { formatSseEvent } from './sseUtils';
import { buildProcessingGroups, validateFileCount, validateFile } from './validation';
import { isAiImportEnabled } from '@/lib/env/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const READ_FAILED_MESSAGE = 'AIの読み取りに失敗しました。ファイルを確認して再度お試しください。';

type GroupFailure =
  | 'FILE_REJECTED'
  | 'FILE_READ_FAILED'
  | 'IMAGE_SANITIZATION_FAILED'
  | 'MODEL_REQUEST_FAILED'
  | 'MODEL_RESPONSE_INVALID_JSON'
  | 'MODEL_RESPONSE_INVALID_SCHEMA'
  | 'STREAM_WRITE_FAILED';

function getImageValidationMessage(error: unknown): string | undefined {
  if (!(error instanceof ExpectedActionError) || error.code !== 'VALIDATION_ERROR') return;
  // Only these application-defined messages may cross the upload boundary.
  switch (error.message) {
    case '画像サイズは10MB以下にしてください':
    case '安全でないファイルはアップロードできません':
    case 'JPEG、PNG、WebPの正常な画像のみアップロードできます':
      return error.message;
  }
}

export async function POST(request: NextRequest) {
  // Feature flag is checked before authentication, body parsing, or Vertex client creation.
  if (!isAiImportEnabled()) {
    return new Response('Not Found', { status: 404 });
  }

  // 1. 組織境界チェック（認証 + 所属確認）— FormData解析前に実施してDoSを防ぐ
  // organizationId はURLパラメータで受け取る（body解析前にチェック可能にするため）
  const organizationId = request.nextUrl.searchParams.get('organizationId');
  if (!organizationId) {
    return new Response('Bad Request: organizationId is required', { status: 400 });
  }

  let authedUserId: string;
  let authedSessionId: string;
  try {
    const user = await getAuthedUser();
    authedUserId = user.id;
    authedSessionId = user.sessionId;
    await assertOrgRole(organizationId);
  } catch {
    return new Response('Unauthorized', { status: 401 });
  }

  // 2. FormData の取り出し（認証済み後）
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return new Response('Bad Request: invalid form data', { status: 400 });
  }

  // 3. ファイル取得とファイル数の検証
  const files = formData.getAll('files[]') as File[];
  const countResult = validateFileCount(files.length);
  if (!countResult.ok) {
    return new Response(`Bad Request: ${countResult.reason}`, { status: 400 });
  }

  // 4. JSON フィールドのパース
  let clients: PromptCandidate[] = [];
  let helpers: PromptCandidate[] = [];
  let formTemplate: FormItem[] = [];
  let grouping: number[][] | null = null;

  try {
    const clientsRaw = formData.get('clients');
    if (clientsRaw) clients = JSON.parse(clientsRaw as string) as PromptCandidate[];

    const helpersRaw = formData.get('helpers');
    if (helpersRaw) helpers = JSON.parse(helpersRaw as string) as PromptCandidate[];

    const formTemplateRaw = formData.get('formTemplate');
    if (formTemplateRaw) formTemplate = JSON.parse(formTemplateRaw as string) as FormItem[];

    const groupingRaw = formData.get('grouping');
    if (groupingRaw) grouping = JSON.parse(groupingRaw as string) as number[][];
  } catch {
    return new Response('Bad Request: invalid JSON in form fields', { status: 400 });
  }

  // 5. AI一括取込の開始を監査ログに記録
  try {
    await recordAuditEvent({
      organizationId,
      actorId: authedUserId,
      action: 'ai_import.started',
      resourceType: 'ai_import',
      sessionId: authedSessionId,
      outcome: 'success',
      details: { source: 'ai_import', model: MODEL_NAME, file_count: files.length },
    });
  } catch {
    // 監査ログの失敗はリクエストをブロックしない（分類だけ記録する）。
    logError('[ai/extract] Failed to write audit log', { organizationId, code: 'AUDIT_WRITE_FAILED' });
  }

  // 6. SSE ストリームを生成。初期化の例外も整形済みの固定情報だけを記録する。
  let prepared: ReturnType<typeof buildExtractionPrompt> & {
    groups: number[][];
    model: ReturnType<typeof getGenerativeModel>;
  };
  try {
    const groups = buildProcessingGroups(files.length, grouping);
    prepared = { groups, ...buildExtractionPrompt({ formTemplate, clients, helpers }), model: getGenerativeModel() };
  } catch {
    logError('[ai/extract] Extraction setup failed', { organizationId, code: 'EXTRACTION_SETUP_FAILED' });
    return new Response(READ_FAILED_MESSAGE, { status: 500 });
  }
  const { groups, systemPrompt, userPromptTemplate, model } = prepared;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      function sendEvent(event: string, data: object) {
        controller.enqueue(encoder.encode(formatSseEvent(event, data)));
      }

      try {
      let recordIndex = 0;

      // 7. グループ単位でファイルを処理
      for (const group of groups) {
        // グループの代表 fileIndex (最初の要素)
        const fileIndex = group[0];
        let failureCode: GroupFailure = 'FILE_READ_FAILED';
        let userMessage = READ_FAILED_MESSAGE;

        try {
          // a. 各ファイルのバリデーション + ArrayBuffer 読み込み
          const parts: Part[] = [{ text: userPromptTemplate }];

          for (const idx of group) {
            const file = files[idx];
            if (!file) continue;

            // ファイルタイプ・サイズ検証
            const fileResult = validateFile(file);
            if (!fileResult.ok) {
              failureCode = 'FILE_REJECTED';
              userMessage = fileResult.reason;
              throw new Error('Import file validation failed');
            }

            const isImage = file.type.startsWith('image/');
            failureCode = isImage ? 'IMAGE_SANITIZATION_FAILED' : 'FILE_READ_FAILED';
            const fileBytes = isImage
              ? await sanitizeUploadedImage(file).then((sanitized) => ({
                  mimeType: sanitized.contentType,
                  data: sanitized.bytes,
                }))
              : {
                  mimeType: file.type,
                  data: Buffer.from(await file.arrayBuffer()),
                };

            parts.push({
              inlineData: {
                mimeType: fileBytes.mimeType,
                data: fileBytes.data.toString('base64'),
              },
            });
          }

          // b. Gemini に送信
          failureCode = 'MODEL_REQUEST_FAILED';
          const result = await model.generateContent({
            contents: [
              {
                role: 'user',
                parts,
              },
            ],
            systemInstruction: { role: 'system', parts: [{ text: systemPrompt }] },
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: ExtractionResponseVertexSchema,
            },
          });

          // c. レスポンスを取得してパース
          failureCode = 'MODEL_RESPONSE_INVALID_JSON';
          userMessage = 'AI の応答形式が不正でした';
          const text = result.response.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
          const parsed: unknown = JSON.parse(text);
          failureCode = 'MODEL_RESPONSE_INVALID_SCHEMA';
          userMessage = READ_FAILED_MESSAGE;
          const validated = ExtractionResponseSchema.parse(parsed);

          // d. 各記録を record イベントとして送信
          failureCode = 'STREAM_WRITE_FAILED';
          for (const record of validated.records) {
            sendEvent('record', {
              type: 'record',
              index: recordIndex,
              fileIndex,
              result: record,
            });
            recordIndex++;
          }
        } catch (err) {
          // エラーやモデル応答の本文は記録しない。次のグループの処理は継続する。
          logError('[ai/extract] File group failed', { organizationId, code: failureCode, fileIndex });
          sendEvent('error', {
            type: 'error',
            fileIndex,
            message: failureCode === 'IMAGE_SANITIZATION_FAILED'
              ? getImageValidationMessage(err) ?? userMessage
              : userMessage,
          });
        } finally {
          sendEvent('group_done', {
            type: 'group_done',
            fileIndex,
          });
        }
      }

      // 8. 完了イベント
      sendEvent('done', { type: 'done', total: recordIndex });
      controller.close();
      } catch {
        logError('[ai/extract] Stream failed', { organizationId, code: 'STREAM_FAILED' });
        controller.error(new Error(READ_FAILED_MESSAGE));
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
}
