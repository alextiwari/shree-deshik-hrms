import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api.dart';

/// (1, 84) App language: हिंदी / English / ગુજરાતી. Main screens, menus and buttons switch; saved on the phone and on the server.
class L {
  static final lang = ValueNotifier<String>('hi');
  static const _store = FlutterSecureStorage();
  static Future<void> load() async { lang.value = await _store.read(key: 'app_lang') ?? 'hi'; }
  static Future<void> set(String l) async { lang.value = l; await _store.write(key: 'app_lang', value: l); try { await Api.I.post('/me/language', {'language': l}); } catch (_) {} }
  static const names = {'hi': 'हिंदी', 'en': 'English', 'gu': 'ગુજરાતી'};
  /// t('Home') → current language. Unknown keys come back unchanged.
  static String t(String k) => _m[k]?[lang.value] ?? k;
  static const Map<String, Map<String, String>> _m = {
    'Home': {'hi': 'होम', 'en': 'Home', 'gu': 'હોમ'},
    'Attendance': {'hi': 'हाज़िरी', 'en': 'Attendance', 'gu': 'હાજરી'},
    'Leave': {'hi': 'छुट्टी', 'en': 'Leave', 'gu': 'રજા'},
    'Money': {'hi': 'पैसे', 'en': 'Money', 'gu': 'પૈસા'},
    'Me': {'hi': 'मैं', 'en': 'Me', 'gu': 'હું'},
    'Admin': {'hi': 'Admin', 'en': 'Admin', 'gu': 'Admin'},
    'Quick actions': {'hi': 'जल्दी के काम', 'en': 'Quick actions', 'gu': 'ઝડપી કામ'},
    'Apply leave': {'hi': 'छुट्टी माँगें', 'en': 'Apply leave', 'gu': 'રજા માંગો'},
    'Permission': {'hi': 'Permission', 'en': 'Permission', 'gu': 'પરવાનગી'},
    'Emergency': {'hi': 'Emergency', 'en': 'Emergency', 'gu': 'ઇમરજન્સી'},
    'Add expense': {'hi': 'ख़र्च डालें', 'en': 'Add expense', 'gu': 'ખર્ચ ઉમેરો'},
    'Payslips': {'hi': 'Salary slip', 'en': 'Payslips', 'gu': 'પગાર સ્લિપ'},
    'My assets': {'hi': 'मेरा सामान', 'en': 'My assets', 'gu': 'મારો સામાન'},
    'Work log': {'hi': 'आज का काम', 'en': 'Work log', 'gu': 'આજનું કામ'},
    'Correction': {'hi': 'सुधार', 'en': 'Correction', 'gu': 'સુધારો'},
    'Tasks': {'hi': 'Tasks', 'en': 'Tasks', 'gu': 'કામ'},
    'Site report': {'hi': 'Site report', 'en': 'Site report', 'gu': 'સાઇટ રિપોર્ટ'},
    'Punch in': {'hi': 'Punch in', 'en': 'Punch in', 'gu': 'પંચ ઇન'},
    'Punch out': {'hi': 'Punch out', 'en': 'Punch out', 'gu': 'પંચ આઉટ'},
    'My profile': {'hi': 'मेरी जानकारी', 'en': 'My profile', 'gu': 'મારી માહિતી'},
    'My documents': {'hi': 'मेरे documents', 'en': 'My documents', 'gu': 'મારા દસ્તાવેજ'},
    'My tasks': {'hi': 'मेरे tasks', 'en': 'My tasks', 'gu': 'મારાં કામ'},
    'Daily work log': {'hi': 'रोज़ का काम', 'en': 'Daily work log', 'gu': 'રોજનું કામ'},
    'Sounds & ringtones': {'hi': 'आवाज़ें और ringtone', 'en': 'Sounds & ringtones', 'gu': 'અવાજ અને રિંગટોન'},
    'Notifications': {'hi': 'सूचनाएँ', 'en': 'Notifications', 'gu': 'સૂચનાઓ'},
    'Dark mode': {'hi': 'Dark mode', 'en': 'Dark mode', 'gu': 'ડાર્ક મોડ'},
    'Text size': {'hi': 'अक्षरों का size', 'en': 'Text size', 'gu': 'અક્ષરનું કદ'},
    'Language': {'hi': 'भाषा', 'en': 'Language', 'gu': 'ભાષા'},
    'Fingerprint login': {'hi': 'Fingerprint login', 'en': 'Fingerprint login', 'gu': 'ફિંગરપ્રિન્ટ લોગિન'},
    'Change password': {'hi': 'Password बदलें', 'en': 'Change password', 'gu': 'પાસવર્ડ બદલો'},
    'Check for update': {'hi': 'Update देखें', 'en': 'Check for update', 'gu': 'અપડેટ જુઓ'},
    'Log out': {'hi': 'Log out', 'en': 'Log out', 'gu': 'લૉગ આઉટ'},
    'Approvals': {'hi': 'Approvals', 'en': 'Approvals', 'gu': 'મંજૂરીઓ'},
    'My Team': {'hi': 'मेरी Team', 'en': 'My Team', 'gu': 'મારી ટીમ'},
    'Meetings': {'hi': 'Meetings', 'en': 'Meetings', 'gu': 'મીટિંગ'},
    'Reception': {'hi': 'Reception', 'en': 'Reception', 'gu': 'રિસેપ્શન'},
    'Material stock': {'hi': 'Material stock', 'en': 'Material stock', 'gu': 'માલ સ્ટોક'},
    'Live locations': {'hi': 'Live location', 'en': 'Live locations', 'gu': 'લાઇવ લોકેશન'},
    'Employees': {'hi': 'Employees', 'en': 'Employees', 'gu': 'કર્મચારીઓ'},
    'Today’s team': {'hi': 'आज की team', 'en': 'Today’s team', 'gu': 'આજની ટીમ'},
    'Ask Shree': {'hi': 'Shree से पूछें', 'en': 'Ask Shree', 'gu': 'Shree ને પૂછો'},
  };
}
