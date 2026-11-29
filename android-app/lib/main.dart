import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'core/api.dart';
import 'core/theme.dart';
import 'core/reminders.dart';
import 'core/session.dart';
import 'screens/login.dart';
import 'screens/shell.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(statusBarColor: Colors.transparent));
  await Api.I.load();
  await Session.I.load();
  await Brand.loadMode();
  Brand.load();
  await Reminders.init();
  runApp(const SdiApp());
}

class SdiApp extends StatelessWidget {
  const SdiApp({super.key});
  @override
  Widget build(BuildContext context) => ValueListenableBuilder<ThemeMode>(valueListenable: Brand.mode, builder: (_, mode, __) => MaterialApp(
        title: 'SDI HRMS', debugShowCheckedModeBanner: false,
        theme: Brand.theme(Brightness.light), darkTheme: Brand.theme(Brightness.dark), themeMode: mode,
        // A saved token opens the app directly; returning users without a token see their photo + fingerprint login.
        home: Api.I.token == null ? const LoginScreen() : const Shell()));
}
