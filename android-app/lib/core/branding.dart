import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';
import 'format.dart';

/// Module 21: the employee-app theme and logo published in the admin web. Cached so the app opens offline.
class Branding extends ChangeNotifier {
  Branding._();
  static final Branding I = Branding._();

  Map<String, dynamic>? data;
  String get companyName => (data?['company']?['appName'] ?? data?['company']?['name'] ?? 'Shree Deshik Infra') as String;
  String get tagline => (data?['company']?['tagline'] ?? 'Your Future, Our Foundation') as String;
  String? get logoUrl {
    final l = data?['theme']?['logo'];
    return l == null ? null : Api.I.absolute(l as String);
  }

  Map<String, dynamic> get _t => Map<String, dynamic>.from((data?['theme']?['tokens'] ?? const {}) as Map);
  Color _c(String k, int fallback) => Color(hexColor(_t[k]) ?? fallback);
  Color get primary => _c('primary', 0xFFE06C37);
  Color get secondary => _c('secondary', 0xFF0F172A);
  Color get success => _c('success', 0xFF15803D);
  Color get warning => _c('warning', 0xFFB45309);
  Color get danger => _c('danger', 0xFFB91C1C);
  Color get muted => _c('muted', 0xFF64748B);

  Future<void> loadCached() async {
    final p = await SharedPreferences.getInstance();
    final s = p.getString('branding');
    if (s != null) data = jsonDecode(s) as Map<String, dynamic>;
  }

  Future<void> refresh() async {
    try {
      final b = await Api.I.get('/branding', {'target': 'employee'});
      data = Map<String, dynamic>.from(b as Map);
      final p = await SharedPreferences.getInstance();
      await p.setString('branding', jsonEncode(data));
      notifyListeners();
    } catch (_) {/* keep cached theme */}
  }

  ThemeMode get mode => switch (data?['theme']?['mode']) { 'dark' => ThemeMode.dark, 'system' => ThemeMode.system, _ => ThemeMode.light };

  ThemeData theme(Brightness b) {
    final dark = b == Brightness.dark;
    final radius = (num.tryParse('${_t['radius'] ?? 14}') ?? 14).toDouble();
    final scheme = ColorScheme.fromSeed(seedColor: primary, brightness: b).copyWith(
      primary: primary,
      secondary: secondary,
      surface: dark ? const Color(0xFF121B2C) : _c('surface', 0xFFFFFFFF),
      onSurface: dark ? const Color(0xFFE7ECF4) : _c('text', 0xFF0F172A),
      error: danger,
    );
    final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius));
    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      scaffoldBackgroundColor: dark ? const Color(0xFF0B1220) : _c('background', 0xFFF6F7FB),
      fontFamily: (_t['font'] as String?) == 'system-ui' ? null : _t['font'] as String?,
      appBarTheme: AppBarTheme(backgroundColor: secondary, foregroundColor: Colors.white, centerTitle: false),
      cardTheme: CardThemeData(shape: shape, elevation: 0.5, margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 6)),
      filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(shape: shape, minimumSize: const Size(64, 48))),
      outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(shape: shape, minimumSize: const Size(64, 44))),
      inputDecorationTheme: InputDecorationTheme(border: OutlineInputBorder(borderRadius: BorderRadius.circular(radius * 0.8)), isDense: true),
      navigationBarTheme: NavigationBarThemeData(indicatorColor: primary.withValues(alpha: 0.18)),
    );
  }
}
