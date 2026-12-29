"use client";

import { useState } from "react";
import type { ExportFile } from "../lib/protocol";
import { createZip, downloadBlob } from "../lib/zip";
import { Dialog } from "./dialog";

function fileName() {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  const date = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())];
  return `present-flow_${date.join("-")}_${two(now.getHours())}${two(now.getMinutes())}.zip`;
}

/** 記録のダウンロードとリセット。リセットは、必ずダウンロードの後に行う。 */
export function RecordsPanel({
  disabled,
  requestExport,
  onReset,
}: {
  disabled: boolean;
  requestExport: () => Promise<ExportFile[]>;
  onReset: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [resetStep, setResetStep] = useState<"confirm" | "saved" | null>(null);

  const download = async () => {
    setSaving(true);
    setFailed(false);
    try {
      downloadBlob(createZip(await requestExport()), fileName());
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const busy = disabled || saving;
  const error = failed && (
    <p role="alert" className="mt-3 text-sm text-danger">
      ダウンロードできませんでした。接続を確認して、もう一度押してください。
    </p>
  );

  return (
    <section className="mt-12 border-t border-seat-edge pt-5">
      <h2 className="font-bold">記録</h2>
      <p className="mt-1 text-sm text-muted">
        座席、発表順、いいね、使用履歴を保存できます。実名版と研究用の匿名版が1つのzipに入ります。
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="button-secondary"
          disabled={busy}
          onClick={download}
        >
          記録をダウンロード
        </button>
        <button
          type="button"
          className="button-danger"
          disabled={busy}
          onClick={() => {
            setFailed(false);
            setResetStep("confirm");
          }}
        >
          全データをリセット
        </button>
      </div>
      {resetStep === null && error}

      {resetStep && (
        <Dialog
          title={
            resetStep === "confirm"
              ? "全データをリセットしますか？"
              : "ファイルを保存できましたか？"
          }
          onClose={() => setResetStep(null)}
        >
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {resetStep === "confirm"
              ? "先に、これまでの記録を自動でダウンロードします。この時点では、まだ何も消えません。"
              : "ダウンロードした zip があることを確かめてから、削除してください。座席、発表順、いいね、使用履歴がすべて消え、元に戻せません。"}
          </p>
          {error}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="button-secondary"
              onClick={() => setResetStep(null)}
            >
              キャンセル
            </button>
            {resetStep === "confirm" ? (
              <button
                type="button"
                className="button-primary"
                disabled={busy}
                onClick={async () => {
                  if (await download()) setResetStep("saved");
                }}
              >
                ダウンロードして次へ
              </button>
            ) : (
              <button
                type="button"
                className="button-danger"
                disabled={busy}
                onClick={() => {
                  onReset();
                  setResetStep(null);
                }}
              >
                全データを削除
              </button>
            )}
          </div>
        </Dialog>
      )}
    </section>
  );
}
