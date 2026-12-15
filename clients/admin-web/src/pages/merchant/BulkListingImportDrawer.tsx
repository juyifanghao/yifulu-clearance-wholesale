import { useEffect, useMemo, useState } from "react";
import {
  CheckCircleOutlined,
  CloudUploadOutlined,
  DownloadOutlined,
  FileExcelOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Input,
  Segmented,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
} from "antd";
import { ConsoleDrawer } from "../../components/console/ConsoleDrawer";
import type {
  BulkListingImportResponseDTO,
  BulkListingImportRowResultDTO,
} from "../../generated/contracts";
import { api } from "../../services/api";
import { httpClient } from "../../services/httpClient";
import {
  CLEARANCE_CSV_TEMPLATE,
  MAX_BULK_IMPORT_ROWS,
  WHOLESALE_CSV_TEMPLATE,
  parseClearanceImportText,
  parseWholesaleImportText,
} from "./bulkImportParser";

const { TextArea } = Input;
const { Text } = Typography;

export type BulkImportScene = "WHOLESALE" | "CLEARANCE";

export interface BulkListingImportDrawerProps {
  open: boolean;
  merchantId: string;
  initialScene: BulkImportScene;
  defaultCategory?: string;
  allowSceneSwitch?: boolean;
  canImport: boolean;
  onClose: () => void;
  onImported: (result: BulkListingImportResponseDTO) => void | Promise<void>;
}

function downloadTextAsCsv(filename: string, csvContent: string) {
  const blob = new Blob(["\uFEFF" + csvContent], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function BulkListingImportDrawer({
  open,
  merchantId,
  initialScene,
  defaultCategory = "GENERAL",
  allowSceneSwitch = false,
  canImport,
  onClose,
  onImported,
}: BulkListingImportDrawerProps) {
  const [scene, setScene] = useState<BulkImportScene>(initialScene);
  const [rawText, setRawText] = useState("");
  const [defaultImageId, setDefaultImageId] = useState("");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [submitting, setSubmitting] = useState<"dryRun" | "commit" | null>(
    null,
  );
  const [errorText, setErrorText] = useState("");
  const [previewResult, setPreviewResult] =
    useState<BulkListingImportResponseDTO | null>(null);
  const [committedResult, setCommittedResult] =
    useState<BulkListingImportResponseDTO | null>(null);

  useEffect(() => {
    if (!open) {
      setRawText("");
      setDefaultImageId("");
      setPreviewResult(null);
      setCommittedResult(null);
      setErrorText("");
      setSubmitting(null);
      setUploadingImage(false);
      return;
    }
    setScene(initialScene);
  }, [open, initialScene]);

  const defaultImageIds = useMemo(
    () =>
      defaultImageId
        .split(/[|;,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [defaultImageId],
  );

  const parsedWholesale = useMemo(
    () =>
      scene === "WHOLESALE"
        ? parseWholesaleImportText(rawText, {
            defaultImageIds,
            defaultCategory,
          })
        : null,
    [scene, rawText, defaultImageIds, defaultCategory],
  );

  const parsedClearance = useMemo(
    () =>
      scene === "CLEARANCE"
        ? parseClearanceImportText(rawText, {
            defaultImageIds,
            defaultCategory,
          })
        : null,
    [scene, rawText, defaultImageIds, defaultCategory],
  );

  const totalRows =
    scene === "WHOLESALE"
      ? (parsedWholesale?.totalDataRows ?? 0)
      : (parsedClearance?.totalDataRows ?? 0);
  const validParsedRows =
    scene === "WHOLESALE"
      ? (parsedWholesale?.rows.length ?? 0)
      : (parsedClearance?.rows.length ?? 0);
  const localParseErrors =
    scene === "WHOLESALE"
      ? (parsedWholesale?.parseErrors ?? [])
      : (parsedClearance?.parseErrors ?? []);

  const canRunDryRun =
    canImport &&
    Boolean(merchantId) &&
    totalRows > 0 &&
    totalRows <= MAX_BULK_IMPORT_ROWS &&
    localParseErrors.length === 0 &&
    validParsedRows === totalRows &&
    submitting === null;

  const canCommit =
    canRunDryRun &&
    previewResult !== null &&
    previewResult.dryRun &&
    previewResult.scene === scene &&
    previewResult.totalRows === totalRows &&
    previewResult.validRows === previewResult.totalRows;

  function resetPreview() {
    setPreviewResult(null);
    setCommittedResult(null);
    setErrorText("");
  }

  function handleSceneChange(next: BulkImportScene) {
    setScene(next);
    setRawText("");
    resetPreview();
  }

  function handleDownloadTemplate() {
    if (scene === "WHOLESALE") {
      downloadTextAsCsv("yifulu-wholesale-import-template.csv", WHOLESALE_CSV_TEMPLATE);
    } else {
      downloadTextAsCsv("yifulu-clearance-import-template.csv", CLEARANCE_CSV_TEMPLATE);
    }
  }

  function handleFillSample() {
    setRawText(
      scene === "WHOLESALE" ? WHOLESALE_CSV_TEMPLATE : CLEARANCE_CSV_TEMPLATE,
    );
    resetPreview();
  }

  async function handleUploadDefaultImage(file: File) {
    setUploadingImage(true);
    setErrorText("");
    try {
      const uploaded = await api.uploadEvidence(file, "PRODUCT");
      setDefaultImageId(uploaded.id);
      resetPreview();
    } catch (err) {
      setErrorText(
        err instanceof Error ? err.message : "上传默认商品图失败，请重试",
      );
    } finally {
      setUploadingImage(false);
    }
    return false;
  }

  async function handleCsvFileSelected(file: File) {
    try {
      const text = await file.text();
      setRawText(text);
      resetPreview();
    } catch {
      setErrorText("读取本地 CSV / TSV 文件失败，请检查文件编码后重试");
    }
    return false;
  }

  async function runBatchImport(dryRun: boolean) {
    setSubmitting(dryRun ? "dryRun" : "commit");
    setErrorText("");
    try {
      const payload =
        scene === "WHOLESALE"
          ? {
              merchantId,
              scene: "WHOLESALE",
              dryRun,
              wholesaleRows: parsedWholesale?.rows ?? [],
              clearanceRows: [],
            }
          : {
              merchantId,
              scene: "CLEARANCE",
              dryRun,
              wholesaleRows: [],
              clearanceRows: parsedClearance?.rows ?? [],
            };

      const res = await httpClient.command("listing.batchImport", payload, {
        surface: "merchant",
      });
      if (dryRun) {
        setPreviewResult(res);
        setCommittedResult(null);
      } else {
        setCommittedResult(res);
        setPreviewResult(res);
        await onImported(res);
      }
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : dryRun
            ? "预检校验失败，请核对表格数据"
            : "批量导入失败，请先执行预检确认所有行通过",
      );
    } finally {
      setSubmitting(null);
    }
  }

  const resultRows: BulkListingImportRowResultDTO[] =
    previewResult?.results ?? [];
  const isBusy = uploadingImage || submitting !== null;
  const isDirty = Boolean(
    (rawText.trim().length > 0 || Boolean(defaultImageId)) && !committedResult,
  );

  return (
    <ConsoleDrawer
      title="批量导入商品 / 清仓资产清单"
      open={open}
      onClose={onClose}
      width={860}
      dirty={isDirty}
      busy={isBusy}
      dirtyConfirmTitle="当前粘贴的批量导入清单尚未提交，确认放弃并关闭吗？"
      dirtyConfirmDescription="关闭后尚未提交的导入表格草稿与预检状态将被放弃。"
      extra={
        <Space>
          <Button
            icon={<DownloadOutlined />}
            disabled={isBusy}
            onClick={handleDownloadTemplate}
          >
            下载 CSV 模板
          </Button>
          <Button
            icon={<FileExcelOutlined />}
            disabled={isBusy}
            onClick={handleFillSample}
          >
            填入示例
          </Button>
        </Space>
      }
      footer={(controls) => (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button disabled={isBusy} onClick={controls.requestClose}>
            关闭
          </Button>
          <Button
            disabled={!canRunDryRun}
            loading={submitting === "dryRun"}
            onClick={() => void runBatchImport(true)}
          >
            行级预检
          </Button>
          <Button
            type="primary"
            disabled={!canCommit}
            loading={submitting === "commit"}
            onClick={() => void runBatchImport(false)}
          >
            一键正式导入提交审核
          </Button>
        </div>
      )}
    >
      <div className="space-y-4">
        <Alert
          type="info"
          showIcon
          title={`支持下载 CSV 模板或直接从 Excel 复制粘贴（单次上限 ${MAX_BULK_IMPORT_ROWS} 行）。先执行「行级预检」，全部通过后一键提交平台审核。`}
        />

        {allowSceneSwitch && (
          <div className="flex items-center gap-3">
            <Text strong>导入板块：</Text>
            <Segmented
              value={scene}
              options={[
                { label: "源头批发商品", value: "WHOLESALE" },
                { label: "企业清仓资产", value: "CLEARANCE" },
              ]}
              onChange={(val) => handleSceneChange(val as BulkImportScene)}
            />
          </div>
        )}

        <div className="rounded-xl border border-line bg-canvas-muted/40 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Text strong>默认商品主图凭证（当表格 images 列为空时自动补齐）</Text>
            <Upload
              accept="image/jpeg,image/png,image/webp"
              showUploadList={false}
              beforeUpload={(file) => {
                void handleUploadDefaultImage(file);
                return false;
              }}
            >
              <Button
                size="small"
                icon={<UploadOutlined />}
                loading={uploadingImage}
                disabled={!canImport}
              >
                上传默认商品图
              </Button>
            </Upload>
          </div>
          <Input
            value={defaultImageId}
            onChange={(e) => {
              setDefaultImageId(e.target.value);
              resetPreview();
            }}
            placeholder="可上传本人商品图片凭证，或手动填写已上传凭证 ID（多个用 | 分隔）"
          />
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Text strong>
              粘贴 Excel 制表符文本或 CSV 内容（已识别 {totalRows} 行数据）
            </Text>
            <Upload
              accept=".csv,.tsv,.txt,text/csv,text/plain"
              showUploadList={false}
              beforeUpload={(file) => {
                void handleCsvFileSelected(file);
                return false;
              }}
            >
              <Button size="small" icon={<CloudUploadOutlined />}>
                从本地 CSV / TSV 文件读取
              </Button>
            </Upload>
          </div>
          <TextArea
            rows={8}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              resetPreview();
            }}
            placeholder={
              scene === "WHOLESALE"
                ? "skuCode,title,category,unit,minOrderQty,purchaseStep,tiers,deliveryMethods,deliveryFeeYuan,stock,images,description,spuId"
                : "title,category,saleMode,assetRef,assetName,assetQty,assetUnit,priceYuan,negotiable,condition,publicLocation,defects,handoverTerms,afterSalesTerms,deliveryMethods,deliveryFeeYuan,expiresAt,images"
            }
          />
        </div>

        {localParseErrors.length > 0 && (
          <Alert
            type="error"
            showIcon
            title={`本地解析发现 ${localParseErrors.length} 处格式错误，请修正后再执行预检与导入`}
            description={
              <ul className="m-0 pl-4 text-caption">
                {localParseErrors.slice(0, 6).map((e, idx) => (
                  <li key={`${e.rowIndex}-${idx}`}>{e.message}</li>
                ))}
              </ul>
            }
          />
        )}

        {errorText && (
          <Alert type="error" showIcon title={errorText} />
        )}

        {committedResult && !committedResult.dryRun && (
          <Alert
            type="success"
            showIcon
            icon={<CheckCircleOutlined />}
            title={`已成功导入 ${committedResult.createdCount} 条${scene === "WHOLESALE" ? "批发商品" : "清仓批次"}并提交平台审核`}
            description={`批次编号：${committedResult.batchId}；创建商品 ID：${committedResult.createdListingIds.join(", ")}`}
          />
        )}

        {resultRows.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Text strong>
                服务端行级校验报告：共 {previewResult?.totalRows ?? 0} 行，通过{" "}
                {previewResult?.validRows ?? 0} 行
              </Text>
              {previewResult &&
                previewResult.validRows === previewResult.totalRows && (
                  <Tag color="success">全部校验通过，可正式导入</Tag>
                )}
            </div>
            <Table<BulkListingImportRowResultDTO>
              size="small"
              rowKey="rowIndex"
              pagination={false}
              dataSource={resultRows}
              columns={[
                { title: "行号", dataIndex: "rowIndex", width: 64 },
                {
                  title: "状态",
                  dataIndex: "valid",
                  width: 90,
                  render: (valid: boolean) =>
                    valid ? (
                      <Tag color="success">通过</Tag>
                    ) : (
                      <Tag color="error">失败</Tag>
                    ),
                },
                {
                  title: scene === "WHOLESALE" ? "SKU 编码" : "资产编号",
                  dataIndex: "skuOrAssetRef",
                  width: 150,
                },
                {
                  title: "商品标题",
                  dataIndex: "title",
                  ellipsis: true,
                },
                {
                  title: "校验说明 / 生成 ID",
                  key: "detail",
                  render: (_v, row) =>
                    row.valid ? (
                      <Text type="success">
                        {row.listingId ? `已创建：${row.listingId}` : "校验通过"}
                      </Text>
                    ) : (
                      <Text type="danger">
                        {row.errorMessage || "商品字段校验未通过，请核对本行数据"}
                      </Text>
                    ),
                },
              ]}
            />
          </div>
        )}
      </div>
    </ConsoleDrawer>
  );
}
