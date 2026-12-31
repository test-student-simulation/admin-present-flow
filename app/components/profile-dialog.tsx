"use client";

import { useState, type FormEvent } from "react";
import {
  countCharacters,
  NAME_MAX_LENGTH,
  normalizeAppUrl,
  normalizeStudentId,
  TITLE_MAX_LENGTH,
  type Profile,
  type Seat,
} from "../lib/protocol";
import { Dialog } from "./dialog";
import { seatLabel } from "./seat-map";

type FieldErrors = Partial<
  Record<"studentId" | "name" | "title" | "appUrl", string>
>;

function validate(profile: Profile): FieldErrors {
  const errors: FieldErrors = {};
  if (!normalizeStudentId(profile.studentId)) {
    errors.studentId = "「25IM0000」の形式で入力してください。";
  }
  if (!profile.name.trim()) {
    errors.name = "氏名を入力してください。";
  } else if (countCharacters(profile.name.trim()) > NAME_MAX_LENGTH) {
    errors.name = `${NAME_MAX_LENGTH}文字以内で入力してください。`;
  }
  if (!profile.title.trim()) {
    errors.title = "発表タイトルを入力してください。";
  } else if (countCharacters(profile.title.trim()) > TITLE_MAX_LENGTH) {
    errors.title = `${TITLE_MAX_LENGTH}文字以内で入力してください。`;
  }
  if (normalizeAppUrl(profile.appUrl) === null) {
    errors.appUrl = "URLを確認してください。例：https://example.com";
  }
  return errors;
}

export function ProfileDialog({
  seat,
  initial,
  busy,
  serverError,
  onSubmit,
  onClose,
}: {
  seat: Seat;
  initial: Profile | null;
  busy: boolean;
  serverError?: string;
  onSubmit: (profile: Profile) => void;
  onClose: () => void;
}) {
  const [profile, setProfile] = useState<Profile>(
    initial ?? {
      studentId: "",
      name: "",
      title: "",
      appUrl: "",
      consent: true,
    },
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const titleLength = countCharacters(profile.title.trim());

  const change = (patch: Partial<Profile>) =>
    setProfile((current) => ({ ...current, ...patch }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validate(profile);
    setErrors(found);
    if (Object.keys(found).length === 0) onSubmit(profile);
  };

  return (
    <Dialog title="発表者情報の入力" onClose={onClose}>
      <p className="mt-1 text-sm text-muted">{seatLabel(seat)}</p>
      <form onSubmit={submit} noValidate className="mt-4 space-y-4">
        <Field
          id="studentId"
          label="学籍番号"
          required
          value={profile.studentId}
          error={errors.studentId}
          placeholder="25IM0000"
          autoCapitalize="characters"
          onChange={(studentId) => change({ studentId })}
        />
        <Field
          id="name"
          label="氏名"
          required
          value={profile.name}
          error={errors.name}
          autoComplete="name"
          onChange={(name) => change({ name })}
        />
        <Field
          id="title"
          label="発表タイトル"
          required
          value={profile.title}
          error={errors.title}
          note={`${titleLength} / ${TITLE_MAX_LENGTH}文字`}
          onChange={(title) => change({ title })}
        />
        <Field
          id="appUrl"
          label="作ったアプリのURL"
          value={profile.appUrl}
          error={errors.appUrl}
          hint="発表一覧で全員に表示されます"
          placeholder="https://"
          inputMode="url"
          autoCapitalize="none"
          onChange={(appUrl) => change({ appUrl })}
        />

        <label className="flex items-start gap-2.5 rounded-lg bg-page p-3 text-xs leading-relaxed">
          <input
            type="checkbox"
            checked={profile.consent}
            onChange={(event) => change({ consent: event.target.checked })}
            className="mt-0.5 size-4 shrink-0 accent-board"
          />
          <span>
            画面を見ていた時間やいいねなどの記録を、個人が分からない形で研究に使用することに同意します。同意しなくても、アプリは使えます。
          </span>
        </label>

        {serverError && (
          <p role="alert" className="text-sm text-danger">
            {serverError}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" className="button-secondary" onClick={onClose}>
            キャンセル
          </button>
          <button type="submit" className="button-primary" disabled={busy}>
            この席に決める
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function Field({
  id,
  label,
  required = false,
  value,
  error,
  note,
  hint,
  onChange,
  ...input
}: {
  id: string;
  label: string;
  required?: boolean;
  value: string;
  error?: string;
  /** 見出しの右に出す短い補足 */
  note?: string;
  /** 入力欄の下に出す説明 */
  hint?: string;
  placeholder?: string;
  inputMode?: "url";
  autoCapitalize?: string;
  autoComplete?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <div className="flex items-center gap-2">
          <label htmlFor={id} className="text-sm font-bold">
            {label}
          </label>
          <span
            aria-hidden
            className={`rounded border px-1.5 py-px text-[11px] font-bold ${
              required
                ? "border-danger bg-danger text-white"
                : "border-seat-edge text-muted"
            }`}
          >
            {required ? "必須" : "任意"}
          </span>
        </div>
        {note && (
          <span className="text-xs text-muted tabular-nums">{note}</span>
        )}
      </div>
      <input
        id={id}
        type="text"
        required={required}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={Boolean(error)}
        aria-describedby={
          [error && `${id}-error`, hint && `${id}-hint`]
            .filter(Boolean)
            .join(" ") || undefined
        }
        autoComplete="off"
        className="text-field mt-1"
        {...input}
      />
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-[11px] text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
