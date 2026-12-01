import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'core/api.dart';
import 'core/theme.dart';
import 'core/reminders.dart';
import 'core/session.dart';
import 'core/lang.dart';
import 'screens/extras.dart';
import 'screens/login.dart';
import 'screens/shell.dart';
import 'screens/permissions.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(statusBarColor: Colors.transparent));
  await Api.I.load();
  // load everything else together (faster start)
  await Future.wait([Session.I.load(), Brand.loadMode(), L.load(), AppLock.load(), Perms.load(), Reminders.init()]);
  Brand.load();
  Timer.periodic(const Duration(minutes: 5), (_) => Brand.refreshMode()); // time-based dark mode
  runApp(const SdiApp());
}

class SdiApp extends StatelessWidget {
  const SdiApp({super.key});
  @override
  Widget build(BuildContext context) => ValueListenableBuilder<String>(valueListenable: L.lang, builder: (_, __, ___) => ValueListenableBuilder<ThemeMode>(valueListenable: Brand.mode, builder: (_, mode, __) => MaterialApp(
        title: 'SDI HRMS', debugShowCheckedModeBanner: false,
        theme: Brand.theme(Brightness.light), darkTheme: Brand.theme(Brightness.dark), themeMode: mode,
        builder: (c, child) => ValueListenableBuilder<double>(valueListenable: Brand.textScale, builder: (c, k, _) {
          final mq = MediaQuery.of(c);
          // Keep every screen and bottom sheet above the phone's own navigation buttons / gesture bar (Android 15 draws apps edge-to-edge)
          return ColoredBox(color: Theme.of(c).colorScheme.surface, child: SafeArea(top: false, left: false, right: false, maintainBottomViewPadding: true,
            child: Builder(builder: (c2) => MediaQuery(data: MediaQuery.of(c2).copyWith(textScaler: TextScaler.linear((mq.textScaler.scale(1) * k).clamp(0.8, 1.6))), child: child!)))); }),
        // A saved token opens the app directly; returning users without a token see their photo + fingerprint login.
        home: Perms.done ? (Api.I.token == null ? const LoginScreen() : const Shell()) : PermissionsPage(next: Api.I.token == null ? const LoginScreen() : const Shell()))));
}
