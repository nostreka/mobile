import { useMessageTimeFormatter } from "../features/threads/useMessageTimeFormatter";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useNowMinuteMs } from "../lib/clock";

/** The time alone today, with its date on another day. */
export function useTimeLabel(at: string | number) {
  const formatTime = useMessageTimeFormatter();
  const locale = useFormattingLocale();
  const date = new Date(at);
  const time = formatTime(date.toISOString(), date.getTime());
  const today = date.toDateString() === new Date(useNowMinuteMs(true)).toDateString();
  return today
    ? time
    : `${date.toLocaleDateString(locale, { day: "numeric", month: "short" })}, ${time}`;
}
