import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api.dart';

/// Brand colours (Shree Deshik Infra: navy + orange). Company name / tagline / logo come from Branding in the admin.
class Brand {
  static String company = 'Shree Deshik Infra';
  static String tagline = 'YOUR FUTURE, OUR FOUNDATION';
  static String? logoUrl;
  static const navy = Color(0xFF14264B), navy2 = Color(0xFF1E3A6E), navy3 = Color(0xFF2B4B86), orange = Color(0xFFE06A37), orange2 = Color(0xFFF4894F), orangeDeep = Color(0xFFC9541F);
  static const ok = Color(0xFF12A150), warn = Color(0xFFD97706), err = Color(0xFFDC2626), blue = Color(0xFF2563EB);

  /// Light / dark / follow phone. Saved on the phone.
  static final mode = ValueNotifier<ThemeMode>(ThemeMode.system);
  static const _store = FlutterSecureStorage();
  /// 'time' = dark from 7 PM to 7 AM, light during the day.
  static String modeKey = 'system';
  static ThemeMode _byTime() { final h = DateTime.now().hour; return h >= 19 || h < 7 ? ThemeMode.dark : ThemeMode.light; }
  static Future<void> loadMode() async { modeKey = await _store.read(key: 'theme_mode') ?? 'system'; refreshMode();
    textScale.value = double.tryParse(await _store.read(key: 'text_scale') ?? '') ?? 1.0; }
  static void refreshMode() { mode.value = modeKey == 'dark' ? ThemeMode.dark : modeKey == 'light' ? ThemeMode.light : modeKey == 'time' ? _byTime() : ThemeMode.system; }
  static Future<void> setModeKey(String k) async { modeKey = k; refreshMode(); await _store.write(key: 'theme_mode', value: k); }
  static Future<void> setMode(ThemeMode m) => setModeKey(m == ThemeMode.dark ? 'dark' : m == ThemeMode.light ? 'light' : 'system');
  /// Bigger text & buttons for staff who find small text hard to read (1.0 normal, 1.15 large, 1.3 extra large).
  static final textScale = ValueNotifier<double>(1.0);
  static Future<void> setTextScale(double v) async { textScale.value = v; await _store.write(key: 'text_scale', value: '$v'); }

  static Future<void> load() async {
    try {
      final b = await Api.I.get('/public/branding');
      company = b['company_name'] ?? company; tagline = b['tagline'] ?? tagline;
      logoUrl = b['logo_url'] != null ? '${Api.I.server}${b['logo_url']}' : null;
    } catch (_) {/* offline: built-in values */}
  }

  static ThemeData theme(Brightness br) {
    final dark = br == Brightness.dark;
    final bg = dark ? const Color(0xFF0B1220) : const Color(0xFFF3F5F9);
    final surface = dark ? const Color(0xFF131C2E) : Colors.white;
    final border = dark ? const Color(0xFF233049) : const Color(0xFFE6E9F0);
    final text = dark ? const Color(0xFFEEF2F8) : const Color(0xFF0F1A2E);
    final muted = dark ? const Color(0xFF93A0B5) : const Color(0xFF6B7689);
    final scheme = ColorScheme.fromSeed(seedColor: orange, brightness: br).copyWith(primary: orange, onPrimary: Colors.white, secondary: navy, onSecondary: Colors.white,
      surface: surface, onSurface: text, outline: border, outlineVariant: border, onSurfaceVariant: muted, error: err, surfaceContainerHighest: dark ? const Color(0xFF1A2438) : const Color(0xFFEEF1F6));
    return ThemeData(useMaterial3: true, brightness: br, colorScheme: scheme, scaffoldBackgroundColor: bg, fontFamily: 'Roboto', fontFamilyFallback: const ['NotoSansDevanagari'],
      appBarTheme: AppBarTheme(backgroundColor: surface, foregroundColor: text, elevation: 0, scrolledUnderElevation: 0, centerTitle: false, titleTextStyle: TextStyle(fontFamily: 'Roboto', fontFamilyFallback: const ['NotoSansDevanagari'], color: text, fontSize: 20, fontWeight: FontWeight.w700)),
      cardTheme: CardTheme(elevation: 0, color: surface, margin: EdgeInsets.zero, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20), side: BorderSide(color: border))),
      dividerTheme: DividerThemeData(color: border, space: 1, thickness: 1),
      filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(backgroundColor: orange, foregroundColor: Colors.white, minimumSize: const Size.fromHeight(52), textStyle: const TextStyle(fontFamily: 'Roboto', fontFamilyFallback: ['NotoSansDevanagari'], fontSize: 15, fontWeight: FontWeight.w700), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)))),
      outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(textStyle: const TextStyle(fontFamily: 'Roboto', fontFamilyFallback: ['NotoSansDevanagari'], fontWeight: FontWeight.w600), minimumSize: const Size(0, 46), side: BorderSide(color: border), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)))),
      inputDecorationTheme: InputDecorationTheme(filled: true, fillColor: dark ? const Color(0xFF0F1828) : Colors.white, contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: border)), enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: border)),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: orange, width: 1.6))),
      navigationBarTheme: NavigationBarThemeData(backgroundColor: surface, indicatorColor: orange.withValues(alpha: dark ? .22 : .13), surfaceTintColor: Colors.transparent, height: 70,
        iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(color: s.contains(WidgetState.selected) ? orange : muted)),
        labelTextStyle: WidgetStateProperty.resolveWith((s) => TextStyle(fontSize: 11.5, fontWeight: s.contains(WidgetState.selected) ? FontWeight.w700 : FontWeight.w500, color: s.contains(WidgetState.selected) ? orange : muted))),
      textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(textStyle: const TextStyle(fontFamily: 'Roboto', fontFamilyFallback: ['NotoSansDevanagari'], fontWeight: FontWeight.w600))),
      chipTheme: ChipThemeData(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)), side: BorderSide(color: border)),
      bottomSheetTheme: BottomSheetThemeData(backgroundColor: surface, showDragHandle: true, shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(26)))),
      snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating));
  }
}
