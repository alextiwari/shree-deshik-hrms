import 'package:flutter/material.dart';
import 'core/api.dart';
import 'core/theme.dart';
import 'core/reminders.dart';
import 'screens/login.dart';
import 'screens/shell.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Api.I.load();
  await Brand.load();
  await Reminders.init();
  runApp(const SdiApp());
}

class SdiApp extends StatelessWidget {
  const SdiApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
        title: Brand.company, debugShowCheckedModeBanner: false,
        theme: Brand.theme(Brightness.light), darkTheme: Brand.theme(Brightness.dark), themeMode: ThemeMode.system,
        home: Api.I.token == null ? const LoginScreen() : const Shell());
}
