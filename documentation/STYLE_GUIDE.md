# SDI HRMS – writing & language style guide (issue #36)

Applies to every screen of the website and the Android app, and to PDFs / Excel exports.

## Languages
- English is the default on the website and in the app. Hindi (हिंदी) and Gujarati (ગુજરાતી) are chosen from the language menu (website) or Me → Language (app).
- Hindi: simple everyday Hindi, always in Devanagari. Familiar English words are written in Devanagari (सैलरी, लॉगिन, पंच आउट, फ़ोटो) – no Latin letters.
- Gujarati: everyday Gujarati in Gujarati script, same rule.
- Latin letters are allowed only for acronyms and brand names: HRMS, CRM, GPS, PDF, HR, ID, PAN, IFSC, UPI, GST, TDS, RERA, QR, OTP, km, WhatsApp, Google, Excel, SDI, RA, CP, 3D.
- Product name "Shree" is श्री in Hindi and શ્રી in Gujarati.

## English
- Sentence case for menu items, buttons, labels and headings ("Leave reports", not "Leave Reports"). Acronyms stay upper case.
- Short, plain, action words on buttons ("Save", "Send to HR", "Add policy").
- Same word for the same thing everywhere (employee, leave, salary slip, policy, site).
- Dates: 12 Dec 2026. Money: ₹1,23,456 (Indian grouping). Time: 6:30 PM.
- Never change user-entered data (names stay exactly as typed).

## Where the words live
- Website: `admin-web/lib/i18n-dict.json` (`en_hi` English → Hindi, `hi_en` Hindi → English, `hi_fix` old mixed Hindi → clean Hindi) and `admin-web/lib/i18n-gu.json` (English → Gujarati).
- App: `android-app/lib/core/lang.dart` (`_e` English → hi/gu, `_h` Hindi → en/gu(+clean hi), `_m` keys → hi/en/gu).
- `tests/e2e/i18n-style.test.mjs` fails the build when a menu item has no Hindi/Gujarati, a translation is blank, Hindi/Gujarati contains stray English words, the default is not English, or a menu item is not in sentence case.

## Typography
- Website: Inter / system UI for Latin; Devanagari and Gujarati use the system Noto fonts (Noto Sans Devanagari / Noto Sans Gujarati) – no forced upper-case (`text-transform`) on translated text.
- App: Material 3 text theme; the same Noto fonts render Hindi and Gujarati on Android.
