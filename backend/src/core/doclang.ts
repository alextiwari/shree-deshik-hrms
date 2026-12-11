import fs from 'fs';
import path from 'path';

/** Language for downloaded PDF / Excel headings (#36 phase 6). Website and app send their chosen language as the X-Lang header. */
export type DocLang = 'en' | 'hi' | 'gu';
export function docLang(req: any): DocLang {
  const v = String(req?.headers?.['x-lang'] ?? req?.query?.lang ?? 'en').toLowerCase();
  return v === 'hi' || v === 'gu' ? v : 'en';
}

/** Headings only. Names, amounts and other data are never translated. Missing words stay in English. */
const WORDS: Record<string, [string, string]> = {
  // payslip
  'PAYSLIP': ['वेतन पर्ची', 'પગાર સ્લિપ'], 'DRAFT': ['ड्राफ़्ट', 'ડ્રાફ્ટ'],
  'Employee': ['कर्मचारी', 'કર્મચારી'], 'Employee ID': ['कर्मचारी ID', 'કર્મચારી ID'], 'Department': ['विभाग', 'વિભાગ'], 'Designation': ['पद', 'હોદ્દો'],
  'Joining date': ['जॉइनिंग तारीख़', 'જોડાવાની તારીખ'], 'Bank': ['बैंक', 'બેંક'],
  'Calendar days': ['कुल दिन', 'કુલ દિવસ'], 'Payable days': ['वेतन वाले दिन', 'પગારવાળા દિવસ'], 'Present': ['हाज़िर', 'હાજર'], 'Half days': ['आधे दिन', 'અડધા દિવસ'],
  'Paid leave': ['सवेतन छुट्टी', 'પગારી રજા'], 'Unpaid/absent': ['बिना वेतन/ग़ैरहाज़िर', 'પગાર વિના/ગેરહાજર'], 'OT hours': ['ओवरटाइम घंटे', 'ઓવરટાઇમ કલાક'],
  'EARNINGS': ['कमाई', 'કમાણી'], 'DEDUCTIONS': ['कटौती', 'કપાત'], 'Gross': ['कुल वेतन', 'કુલ પગાર'], 'Deductions': ['कटौती', 'કપાત'], 'NET PAY': ['हाथ में वेतन', 'ચોખ્ખો પગાર'],
  'Policies': ['नियम', 'નિયમો'], 'Day rate': ['एक दिन का वेतन', 'એક દિવસનો પગાર'], 'divisor': ['भाजक', 'ભાજક'], 'Reviewed notes': ['जाँचे गए नोट', 'તપાસેલી નોંધ'],
  // report frame
  'Generated': ['बनाया गया', 'બનાવ્યું'], 'TOTAL': ['कुल', 'કુલ'], 'No records for the selected filters.': ['चुने गए फ़िल्टर में कोई रिकॉर्ड नहीं।', 'પસંદ કરેલા ફિલ્ટરમાં કોઈ રેકોર્ડ નથી.'],
  // leave report titles
  'Daily Leave Report': ['रोज़ की छुट्टी रिपोर्ट', 'રોજની રજા રિપોર્ટ'], 'Monthly Leave Report': ['मासिक छुट्टी रिपोर्ट', 'માસિક રજા રિપોર્ટ'],
  'Employee-wise Leave Ledger': ['कर्मचारी-वार छुट्टी खाता', 'કર્મચારી પ્રમાણે રજા ખાતું'], 'Department-wise Leave Report': ['विभाग-वार छुट्टी रिपोर्ट', 'વિભાગ પ્રમાણે રજા રિપોર્ટ'],
  'Site-wise Leave Report': ['साइट-वार छुट्टी रिपोर्ट', 'સાઇટ પ્રમાણે રજા રિપોર્ટ'], 'Annual Leave Summary': ['सालाना छुट्टी सारांश', 'વાર્ષિક રજા સારાંશ'],
  'LWP and Salary Deduction Report': ['बिना वेतन छुट्टी और वेतन कटौती रिपोर्ट', 'પગાર વિનાની રજા અને પગાર કપાત રિપોર્ટ'], 'Pending Approval Report': ['बाकी मंज़ूरी रिपोर्ट', 'બાકી મંજૂરી રિપોર્ટ'],
  'Earned Leave Carry Forward Report': ['अर्जित छुट्टी आगे ले जाने की रिपोर्ट', 'કમાયેલી રજા આગળ લઈ જવાની રિપોર્ટ'], 'Unauthorized Absence Report': ['बिना अनुमति ग़ैरहाज़िरी रिपोर्ट', 'પરવાનગી વિના ગેરહાજરી રિપોર્ટ'],
  'Compensatory Off Report': ['कॉम्प-ऑफ़ रिपोर्ट', 'કૉમ્પ-ઑફ રિપોર્ટ'], 'Work From Home Report': ['घर से काम रिपोर्ट', 'ઘરેથી કામ રિપોર્ટ'],
  // leave report columns
  'Age (days)': ['कितने दिन से', 'કેટલા દિવસથી'], 'Applied': ['आवेदन', 'અરજી'], 'Attendance': ['हाज़िरी', 'હાજરી'], 'Balance': ['बैलेंस', 'બેલેન્સ'], 'Basis': ['आधार', 'આધાર'],
  'By': ['द्वारा', 'દ્વારા'], 'Code': ['कोड', 'કોડ'], 'Compliant': ['नियम अनुसार', 'નિયમ મુજબ'], 'Date': ['तारीख़', 'તારીખ'], 'Day': ['दिन', 'દિવસ'], 'Days': ['दिन', 'દિવસ'],
  'Details': ['विवरण', 'વિગત'], 'Double wages ₹': ['दोगुना वेतन ₹', 'બમણો પગાર ₹'], 'Earned': ['अर्जित', 'કમાયેલી'], 'Employees on leave': ['छुट्टी पर कर्मचारी', 'રજા પર કર્મચારી'],
  'Encashment due': ['नक़द भुगतान बाकी', 'રોકડ ચુકવણી બાકી'], 'Entry': ['एंट्री', 'એન્ટ્રી'], 'Expired': ['समाप्त', 'સમાપ્ત'], 'Expires': ['समाप्ति', 'સમાપ્તિ'], 'Explanation': ['सफ़ाई', 'ખુલાસો'],
  'From': ['से', 'થી'], 'HR note': ['HR नोट', 'HR નોંધ'], 'Half': ['आधा', 'અડધું'], 'Hours': ['घंटे', 'કલાક'], 'LWP days': ['बिना वेतन दिन', 'પગાર વિનાના દિવસ'],
  'LWP deduction ₹': ['बिना वेतन कटौती ₹', 'પગાર વિના કપાત ₹'], 'Lapsed over cap': ['सीमा से ज़्यादा, ख़त्म', 'મર્યાદાથી વધુ, પૂરી'], 'Leave': ['छुट्टी', 'રજા'], 'Level': ['स्तर', 'સ્તર'],
  'Paid': ['सवेतन', 'પગારી'], 'Pay': ['वेतन', 'પગાર'], 'Per-day ₹': ['प्रति दिन ₹', 'પ્રતિ દિવસ ₹'], 'Reason / status': ['कारण / स्थिति', 'કારણ / સ્થિતિ'], 'Reason': ['कारण', 'કારણ'],
  'Regularised by': ['ठीक किया', 'સુધાર્યું'], 'Request': ['अनुरोध', 'વિનંતી'], 'Requests': ['अनुरोध', 'વિનંતીઓ'], 'Site': ['साइट', 'સાઇટ'], 'Source': ['स्रोत', 'સ્રોત'], 'Status': ['स्थिति', 'સ્થિતિ'],
  'To': ['तक', 'સુધી'], 'Total LOP ₹': ['कुल वेतन कटौती ₹', 'કુલ પગાર કપાત ₹'], 'Total leave days': ['कुल छुट्टी दिन', 'કુલ રજા દિવસ'], 'Unauthorized days': ['बिना अनुमति दिन', 'પરવાનગી વિના દિવસ'],
  'Unpaid (LWP)': ['बिना वेतन (LWP)', 'પગાર વિના (LWP)'], 'Used': ['इस्तेमाल', 'વપરાયેલી'], 'WFH days': ['घर से काम के दिन', 'ઘરેથી કામના દિવસ'], 'Waiting for': ['किसका इंतज़ार', 'કોની રાહ'],
  'Work reports': ['काम रिपोर्ट', 'કામ રિપોર્ટ'], 'Worked on': ['काम का दिन', 'કામનો દિવસ'],
};
export function dt(lang: DocLang, s: string): string { if (lang === 'en') return s; const w = WORDS[s]; return w ? (lang === 'hi' ? w[0] : w[1]) : s; }
export const DOC_WORDS = WORDS;

/** Registers 'R' / 'B' fonts on a PDFKit document: DejaVu for English, Noto Devanagari / Gujarati for Hindi / Gujarati (both also cover English letters, digits and ₹). */
export function pdfFonts(doc: any, lang: DocLang): { R: string; B: string; unicode: boolean } {
  const dir = path.join(__dirname, '../../assets');
  const pick = lang === 'hi' ? ['NotoSansDevanagari_400Regular.ttf', 'NotoSansDevanagari_700Bold.ttf'] : lang === 'gu' ? ['NotoSansGujarati_400Regular.ttf', 'NotoSansGujarati_700Bold.ttf'] : ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf'];
  const r = path.join(dir, pick[0]), b = path.join(dir, pick[1]);
  if (!fs.existsSync(r)) return lang === 'en' ? { R: 'Helvetica', B: 'Helvetica-Bold', unicode: false } : pdfFonts(doc, 'en');
  doc.registerFont('R', r); doc.registerFont('B', fs.existsSync(b) ? b : r);
  return { R: 'R', B: 'B', unicode: true };
}
