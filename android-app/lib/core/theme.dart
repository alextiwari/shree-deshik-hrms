import 'package:flutter/material.dart';
import 'api.dart';

/// Theme comes from the Branding & Theme Builder (no app update needed to change colours).
class Brand {
  static String company = 'Shree Deshik Infra';
  static String tagline = 'YOUR FUTURE, OUR FOUNDATION';
  static String? logoUrl;
  static Map<String, dynamic> light = {};
  static Map<String, dynamic> dark = {};
  static Color c(Map m, String k, int fb) { final v = m[k]; if (v is String && v.length == 7) return Color(int.parse('FF${v.substring(1)}', radix: 16)); return Color(fb); }

  static Future<void> load() async {
    try {
      final b = await Api.I.get('/public/branding');
      company = b['company_name'] ?? company; tagline = b['tagline'] ?? tagline;
      logoUrl = b['logo_url'] != null ? '${Api.I.server}${b['logo_url']}' : null;
      light = Map<String, dynamic>.from(b['employee_theme']?['light'] ?? {}); dark = Map<String, dynamic>.from(b['employee_theme']?['dark'] ?? {});
    } catch (_) {/* offline: built-in colours */}
  }
  static ThemeData theme(Brightness br) {
    final m = br == Brightness.dark ? dark : light;
    final primary = c(m, 'primary', 0xFFE06A37), secondary = c(m, 'secondary', 0xFF14264B);
    final scheme = ColorScheme.fromSeed(seedColor: primary, brightness: br, primary: primary, secondary: secondary, surface: c(m, 'surface', br == Brightness.dark ? 0xFF151E33 : 0xFFFFFFFF));
    return ThemeData(useMaterial3: true, colorScheme: scheme, scaffoldBackgroundColor: c(m, 'background', br == Brightness.dark ? 0xFF0D1424 : 0xFFF4F6FA),
      appBarTheme: AppBarTheme(backgroundColor: secondary, foregroundColor: Colors.white),
      cardTheme: CardTheme(elevation: 0, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: BorderSide(color: c(m, 'border', 0xFFE2E6EE)))),
      filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)))),
      inputDecorationTheme: InputDecorationTheme(border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)), filled: true));
  }
}
