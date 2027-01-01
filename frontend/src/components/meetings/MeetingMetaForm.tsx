"use client"

import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useI18n } from "@/lib/i18n"
import { getMeetingsMessages } from "@/lib/meetings-i18n"
import type {
  MeetingFormValues,
  PrimaryLanguageOption,
} from "@/components/meetings/utils"

export interface MeetingMetaFormProps {
  values: MeetingFormValues
  llmModels: string[]
  defaultLlmModel: string
  llmLoadError: boolean
  onChange: (patch: Partial<MeetingFormValues>) => void
}

export function MeetingMetaForm({
  values,
  llmModels,
  defaultLlmModel,
  llmLoadError,
  onChange,
}: MeetingMetaFormProps) {
  const { locale } = useI18n()
  const m = getMeetingsMessages(locale)

  const languageItems: ReadonlyArray<{
    value: PrimaryLanguageOption
    label: string
  }> = [
    { value: "zh-TW", label: m.capture.langZhTw },
    { value: "zh-CN", label: m.capture.langZhCn },
    { value: "en", label: m.capture.langEn },
    { value: "ja", label: m.capture.langJa },
    { value: "ko", label: m.capture.langKo },
  ]

  return (
    <FieldGroup>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field>
          <FieldLabel htmlFor="meeting-title">
            {m.capture.fieldTitle}
          </FieldLabel>
          <Input
            id="meeting-title"
            type="text"
            value={values.title}
            placeholder={m.capture.fieldTitlePlaceholder}
            onChange={(e) => onChange({ title: e.target.value })}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="meeting-time">
            {m.capture.fieldTime}
          </FieldLabel>
          <Input
            id="meeting-time"
            type="datetime-local"
            value={values.meetingTime}
            onChange={(e) => onChange({ meetingTime: e.target.value })}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="meeting-asr-model">
            {m.capture.fieldAsrModel}
          </FieldLabel>
          <Select
            value={values.asrModel}
            onValueChange={(val) => {
              if (val === "2b" || val === "nano" || val === "tinyasr") {
                onChange({ asrModel: val })
              }
            }}
          >
            <SelectTrigger id="meeting-asr-model" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="2b">{m.capture.asr2b}</SelectItem>
                <SelectItem value="nano">{m.capture.asrNano}</SelectItem>
                <SelectItem value="tinyasr">{m.capture.asrTinyasr}</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>

        <Field>
          <FieldLabel htmlFor="meeting-primary-lang">
            {m.capture.fieldLanguage}
          </FieldLabel>
          <Select
            value={values.primaryLang}
            onValueChange={(val) => {
              if (val) {
                onChange({ primaryLang: val as PrimaryLanguageOption })
              }
            }}
          >
            <SelectTrigger id="meeting-primary-lang" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {languageItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>

        <Field className="sm:col-span-2">
          <FieldLabel htmlFor="meeting-llm-model">
            {m.capture.fieldLlmModel}
          </FieldLabel>
          <Select
            value={values.llmModel || "__default__"}
            onValueChange={(val) => {
              onChange({
                llmModel: val === "__default__" || !val ? "" : val,
              })
            }}
          >
            <SelectTrigger id="meeting-llm-model" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {llmModels.length === 0 ? (
                  <SelectItem value="__default__">
                    {llmLoadError
                      ? m.capture.backendDefaultModel
                      : m.capture.defaultModelLabel}
                  </SelectItem>
                ) : (
                  llmModels.map((modelName) => (
                    <SelectItem key={modelName} value={modelName}>
                      {modelName === defaultLlmModel
                        ? `${modelName} (${m.capture.defaultModelLabel})`
                        : modelName}
                    </SelectItem>
                  ))
                )}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </div>

      <Field>
        <FieldLabel htmlFor="meeting-custom-instructions">
          {m.capture.fieldCustomInstructions}
        </FieldLabel>
        <Textarea
          id="meeting-custom-instructions"
          rows={2}
          value={values.customInstructions}
          placeholder={m.capture.customInstructionsPlaceholder}
          onChange={(e) => onChange({ customInstructions: e.target.value })}
        />
      </Field>
    </FieldGroup>
  )
}
