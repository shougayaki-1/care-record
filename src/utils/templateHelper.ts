// src/utils/templateHelper.ts

import { FormItem } from '@/constants/formTemplates';
import { formTagKeyMap } from '../../supabase/functions/_shared/form-document-candidate';

// 他の画面ファイル（clients/[id]/page.tsx等）でのインポート互換性を維持するため、
// 集約先の型定義をここで安全に再エクスポートします。
export type { FormItem };

export type FormValue = string | number | boolean | string[] | null | undefined;

/**
 * フォームの設定(Schema)を元に、UUIDと日本語キーの対応マップを生成します
 */
export const generateKeyMap = (schema: FormItem[]) => formTagKeyMap(schema);

/**
 * GASに送信するために、スキーマのID部分を日本語キーに置換した新しいスキーマを作成します
 */
export const convertSchemaToReadable = (schema: FormItem[]) => {
    const keyMap = generateKeyMap(schema);
    return schema.map(item => ({
        ...item,
        id: keyMap[item.id] || item.id
    }));
};

/**
 * 記録データ(UUIDキー)を、日本語キーのデータに変換します
 */
export const convertDataToReadable = (data: Record<string, FormValue>, schema: FormItem[]) => {
    const keyMap = generateKeyMap(schema);
    const newData: Record<string, FormValue> = {};

    Object.keys(data).forEach(key => {
        // detail項目の処理 (uuid_detail -> 日本語_詳細)
        if (key.endsWith('_detail')) {
            const originalId = key.replace('_detail', '');
            const newKey = keyMap[originalId] ? `${keyMap[originalId]}_詳細` : key;
            newData[newKey] = data[key];
        }
        // 通常項目の処理
        else if (keyMap[key]) {
            newData[keyMap[key]] = data[key];
        }
        // マップにないもの（基本情報など）はそのまま維持
        else {
            newData[key] = data[key];
        }
    });

    return newData;
};