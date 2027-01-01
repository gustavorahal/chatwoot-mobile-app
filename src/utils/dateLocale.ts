import { format } from 'date-fns';
import type { Locale } from 'date-fns';
import af from 'date-fns/locale/af';
import ar from 'date-fns/locale/ar-SA';
import ca from 'date-fns/locale/ca';
import cs from 'date-fns/locale/cs';
import da from 'date-fns/locale/da';
import de from 'date-fns/locale/de';
import el from 'date-fns/locale/el';
import es from 'date-fns/locale/es';
import fa from 'date-fns/locale/fa-IR';
import fi from 'date-fns/locale/fi';
import fr from 'date-fns/locale/fr';
import he from 'date-fns/locale/he';
import hu from 'date-fns/locale/hu';
import id from 'date-fns/locale/id';
import it from 'date-fns/locale/it';
import ja from 'date-fns/locale/ja';
import ko from 'date-fns/locale/ko';
import nl from 'date-fns/locale/nl';
import no from 'date-fns/locale/nb';
import pl from 'date-fns/locale/pl';
import pt from 'date-fns/locale/pt';
import ptBR from 'date-fns/locale/pt-BR';
import ro from 'date-fns/locale/ro';
import ru from 'date-fns/locale/ru';
import sr from 'date-fns/locale/sr';
import sv from 'date-fns/locale/sv';
import ta from 'date-fns/locale/ta';
import tr from 'date-fns/locale/tr';
import uk from 'date-fns/locale/uk';
import vi from 'date-fns/locale/vi';
import zhCN from 'date-fns/locale/zh-CN';
import zhTW from 'date-fns/locale/zh-TW';

import i18n from '@/i18n';

// date-fns has "31 dez 2026" as the medium date. In Brazil it is "31 de dez. de 2026".
const pt_BR: Locale = {
  ...ptBR,
  formatLong: {
    ...ptBR.formatLong!,
    date: (options: { width: string }) =>
      options.width === 'medium' ? "d 'de' MMM'.' 'de' y" : ptBR.formatLong!.date(options),
  },
};

// Keyed by app locale. English and the languages date-fns does not have keep the English formats.
const DATE_LOCALES: Record<string, Locale | undefined> = {
  af,
  ar,
  ca,
  cs,
  da,
  de,
  el,
  es,
  fa,
  fi,
  fr,
  he,
  hu,
  id,
  it,
  ja,
  ko,
  nl,
  no,
  pl,
  pt,
  pt_BR,
  ro,
  ru,
  sr,
  sv,
  ta,
  tr,
  uk,
  vi,
  zh_CN: zhCN,
  zh_TW: zhTW,
};

export const getDateLocale = () => DATE_LOCALES[i18n.locale];

export const formatInAppLanguage = (date: Date, englishFormat: string, localizedFormat: string) => {
  const locale = getDateLocale();
  return locale ? format(date, localizedFormat, { locale }) : format(date, englishFormat);
};

/** Such as "31/12". The order and the separator come from the language. */
export const formatDayAndMonth = (date: Date, locale: Locale) => {
  const shortDate: string = locale.formatLong!.date({ width: 'short' });
  return format(date, shortDate.replace(/[^a-zA-Z]*y+[^a-zA-Z]*/, ''), { locale });
};
