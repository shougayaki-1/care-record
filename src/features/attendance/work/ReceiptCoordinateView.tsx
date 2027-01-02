import { Typography } from '@/components/ui/mui';
import type { ReceiptCoordinate } from './receiptCoordinate';

export function ReceiptCoordinateView({receipt}:{receipt:ReceiptCoordinate}){
 return <details><summary>AIでこの受付結果を確認する</summary>
  <Typography variant="body2">外部照会を許可している場合、次の受付情報をコピーしてAIに結果照会を依頼できます。受付の有無を推測しないでください。</Typography>
  <Typography component="pre" variant="body2" sx={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',userSelect:'text'}}>{JSON.stringify(receipt)}</Typography>
 </details>;
}
