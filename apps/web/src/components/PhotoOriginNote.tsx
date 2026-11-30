import type { components } from "@nagarsaathi/contracts";
import { useI18n } from "../i18n";

type PhotoOrigin = components["schemas"]["MediaSummary"]["photo_origin"];

export function PhotoOriginNote({ origin }: { origin: PhotoOrigin }) {
  const { t } = useI18n();
  return origin ? (
    <p className="location-line">{t(`photo.origin.${origin}`)}</p>
  ) : null;
}
