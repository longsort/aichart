import { wmsControlCompact } from '@/components/wms/wms-form-styles';
import { isScs316 } from '@/lib/wms/material';
import { itemCodeFaceInputClass } from '@/lib/wms/flange-face';

/** 압력·사이즈·품번/명칭 입력 3열 — form={formId}로 외부 폼에 연결 */
export function SkuIdentityEditCells({
  formId,
  itemCode,
  itemName,
  pressureClass,
  size,
  materialType,
}: {
  formId: string;
  itemCode: string;
  itemName: string;
  pressureClass: string;
  size: string;
  materialType?: string | null;
}) {
  const red = isScs316(materialType);
  const codeClass = itemCodeFaceInputClass(itemCode, itemName, {
    materialType,
    is316: red,
  });
  return (
    <>
      <td className="px-2 py-2">
        <input
          form={formId}
          name="pressureClass"
          type="text"
          defaultValue={pressureClass || ''}
          className={`${wmsControlCompact} w-[7.5rem] ${red ? 'text-red-200' : 'text-teal-100'}`}
          aria-label={`${itemCode} 압력`}
          required
        />
      </td>
      <td className="px-2 py-2">
        <input
          form={formId}
          name="size"
          type="text"
          defaultValue={size || ''}
          className={`${wmsControlCompact} w-20 ${red ? 'text-red-200' : 'text-sky-100'}`}
          aria-label={`${itemCode} 사이즈`}
          required
        />
      </td>
      <td className="px-2 py-2">
        <div className="flex min-w-[12rem] flex-col gap-1">
          <input
            form={formId}
            name="itemCode"
            type="text"
            defaultValue={itemCode}
            className={`${wmsControlCompact} font-mono text-xs ${codeClass}`}
            aria-label={`${itemCode} 품번`}
            required
          />
          <input
            form={formId}
            name="itemName"
            type="text"
            defaultValue={itemName || ''}
            className={`${wmsControlCompact} text-xs ${red ? 'text-red-300/90' : 'text-slate-300'}`}
            aria-label={`${itemCode} 명칭`}
            required
          />
        </div>
      </td>
    </>
  );
}
