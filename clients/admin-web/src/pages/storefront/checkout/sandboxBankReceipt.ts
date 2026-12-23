import { formatShanghaiDateTime } from "../../../domain/dateTime";
import { BRAND } from "../../../generated/brand";
import { formatYuan } from "../storefrontFormat";

export interface SandboxBankPayeeInfo {
  accountName: string;
  bankBranch: string;
  accountNo: string;
  simulated?: boolean;
}

export const DEFAULT_SANDBOX_BANK_PAYEE: SandboxBankPayeeInfo = {
  accountName: `${BRAND.legalEntityName}（演示沙箱户）`,
  bankBranch: "招商银行杭州萧山支行（模拟）",
  accountNo: "5719 0000 8888 0001",
  simulated: true,
};

export async function createSandboxBankReceiptFile(
  orderId: string,
  totalCents: number,
  resolvedBankPayee?: SandboxBankPayeeInfo | null,
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 420;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#fffdf8";
    ctx.fillRect(0, 0, 720, 420);
    ctx.strokeStyle = "#d97706";
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 18, 684, 384);
    ctx.fillStyle = "#b45309";
    ctx.font = "bold 24px sans-serif";
    ctx.fillText("模拟沙箱银行电子回单（非真实资金凭证）", 44, 68);
    ctx.fillStyle = "#334155";
    ctx.font = "18px sans-serif";
    ctx.fillText(
      `收款户名：${resolvedBankPayee?.accountName ?? DEFAULT_SANDBOX_BANK_PAYEE.accountName}`,
      44,
      128,
    );
    ctx.fillText(
      `收款开户行：${resolvedBankPayee?.bankBranch ?? DEFAULT_SANDBOX_BANK_PAYEE.bankBranch}`,
      44,
      168,
    );
    ctx.fillText(
      `收款账号：${resolvedBankPayee?.accountNo ?? DEFAULT_SANDBOX_BANK_PAYEE.accountNo}`,
      44,
      208,
    );
    ctx.fillText(`关联订单号：${orderId}`, 44, 256);
    ctx.fillStyle = "#c2410c";
    ctx.font = "bold 24px sans-serif";
    ctx.fillText(`模拟汇款金额：¥${formatYuan(totalCents)}`, 44, 310);
    ctx.fillStyle = "#64748b";
    ctx.font = "15px sans-serif";
    ctx.fillText(
      `生成时间：${formatShanghaiDateTime(new Date().toISOString(), true)} (北京时间) · 仅供本地沙箱核验演练`,
      44,
      366,
    );
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (blob) {
      return new File([blob], `sandbox-voucher-${orderId.slice(-6)}.png`, {
        type: "image/png",
      });
    }
  }
  const fallbackBytes = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII=",
    ),
    (c) => c.charCodeAt(0),
  );
  return new File([fallbackBytes], `sandbox-voucher-${orderId.slice(-6)}.png`, {
    type: "image/png",
  });
}
