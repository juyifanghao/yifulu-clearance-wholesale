import { useMemo, useState } from "react";
import { UploadOutlined, DownloadOutlined } from "@ant-design/icons";
import { Alert, Button, Input, Modal, Space, Table, Tag } from "antd";
import {
  downloadBatchWaybillTemplate,
  parseBatchWaybillCsv,
  type ParsedWaybillCsvRow,
} from "../../utils/printSheets";

export interface BatchWaybillExecutionItem {
  row: ParsedWaybillCsvRow;
  matched: boolean;
  matchHint: string;
}

export function BatchWaybillImportModal({
  open,
  mode,
  title,
  resolveMatch,
  onExecuteRow,
  onCompleted,
  onClose,
}: {
  open: boolean;
  mode: "dispatch" | "order";
  title: string;
  resolveMatch: (targetId: string) => { matched: boolean; hint: string };
  onExecuteRow: (row: ParsedWaybillCsvRow) => Promise<void>;
  onCompleted: (summary: { succeeded: number; failed: number }) => void;
  onClose: () => void;
}) {
  const [rawText, setRawText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState<
    Record<number, { ok: boolean; message: string }>
  >({});

  const parsedRows = useMemo(() => parseBatchWaybillCsv(rawText), [rawText]);
  const previewRows: BatchWaybillExecutionItem[] = useMemo(
    () =>
      parsedRows.map((row) => {
        const res = resolveMatch(row.targetId);
        return { row, matched: res.matched, matchHint: res.hint };
      }),
    [parsedRows, resolveMatch],
  );
  const actionableRows = useMemo(
    () => previewRows.filter((item) => item.matched),
    [previewRows],
  );

  const handleFileChange = (file?: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setRawText(typeof reader.result === "string" ? reader.result : "");
      setResults({});
    };
    reader.readAsText(file, "utf-8");
  };

  const handleRun = async () => {
    if (submitting || actionableRows.length === 0) return;
    setSubmitting(true);
    const nextResults: Record<number, { ok: boolean; message: string }> = {};
    let succeeded = 0;
    let failed = 0;
    try {
      for (const item of actionableRows) {
        try {
          await onExecuteRow(item.row);
          nextResults[item.row.lineNo] = { ok: true, message: "发货成功" };
          succeeded += 1;
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : "提交失败，请核对单据状态";
          nextResults[item.row.lineNo] = { ok: false, message: msg };
          failed += 1;
        }
        setResults({ ...nextResults });
      }
      onCompleted({ succeeded, failed });
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    if (submitting) return;
    setRawText("");
    setResults({});
    onClose();
  };

  return (
    <Modal
      open={open}
      width={760}
      destroyOnHidden
      mask={{ closable: !submitting }}
      closable={!submitting}
      title={title}
      onCancel={handleClose}
      footer={
        <Space>
          <Button disabled={submitting} onClick={handleClose}>
            关闭
          </Button>
          <Button
            type="primary"
            loading={submitting}
            disabled={actionableRows.length === 0}
            onClick={() => void handleRun()}
          >
            {submitting
              ? "批量回传中…"
              : `提交已匹配的 ${actionableRows.length} 条运单`}
          </Button>
        </Space>
      }
    >
      <div className="space-y-3">
        <Alert
          type="info"
          showIcon
          title={`按“${mode === "dispatch" ? "派单号" : "订单号"},快递公司,运单号”三列导入（支持 CSV 或从 Excel 直接粘贴），将自动按可发余额逐单录入并生成回执。`}
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Space wrap>
            <Button
              size="small"
              icon={<DownloadOutlined />}
              onClick={() => downloadBatchWaybillTemplate(mode)}
            >
              下载 CSV 模板
            </Button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-line bg-surface px-2.5 py-1 text-dense text-ink-primary hover:border-brand-primary">
              <UploadOutlined />
              <span>选择 CSV 文件</span>
              <input
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                className="hidden"
                disabled={submitting}
                onChange={(e) => {
                  handleFileChange(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
          </Space>
          <span className="text-dense text-ink-muted">
            已识别 {parsedRows.length} 行 · 可执行 {actionableRows.length} 行
          </span>
        </div>

        <Input.TextArea
          rows={5}
          disabled={submitting}
          value={rawText}
          onChange={(e) => {
            setRawText(e.target.value);
            setResults({});
          }}
          placeholder={
            mode === "dispatch"
              ? "dsp_001,顺丰速运,SF1234567890\ndsp_002,中通快递,ZTO9876543210"
              : "ord_001,顺丰速运,SF1234567890\nord_002,德邦快递,DPK9876543210"
          }
        />

        {previewRows.length > 0 && (
          <Table<BatchWaybillExecutionItem>
            size="small"
            pagination={false}
            scroll={{ y: 220 }}
            rowKey={(item) => `${item.row.lineNo}-${item.row.targetId}`}
            dataSource={previewRows}
            columns={[
              {
                title: mode === "dispatch" ? "派单号" : "订单号",
                key: "targetId",
                width: 170,
                render: (_, item) => item.row.targetId,
              },
              {
                title: "快递公司",
                key: "carrier",
                width: 110,
                render: (_, item) => item.row.carrier,
              },
              {
                title: "运单号",
                key: "trackingNo",
                width: 160,
                render: (_, item) => item.row.trackingNo,
              },
              {
                title: "校验 / 执行结果",
                key: "status",
                render: (_, item) => {
                  const executed = results[item.row.lineNo];
                  if (executed) {
                    return (
                      <Tag
                        color={executed.ok ? "success" : "error"}
                        variant="filled"
                        className="m-0"
                      >
                        {executed.message}
                      </Tag>
                    );
                  }
                  return (
                    <Tag
                      color={item.matched ? "processing" : "warning"}
                      variant="filled"
                      className="m-0"
                    >
                      {item.matchHint}
                    </Tag>
                  );
                },
              },
            ]}
          />
        )}
      </div>
    </Modal>
  );
}
