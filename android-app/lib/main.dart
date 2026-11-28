import 'dart:async';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';

import 'core/alerts.dart';
import 'core/api.dart';
import 'core/branding.dart';
import 'core/session.dart';
import 'core/tracking.dart';
import 'screens/attendance.dart';
import 'screens/home.dart';
import 'screens/leave.dart';
import 'screens/more.dart';
import 'screens/tasks.dart';
import 'ui/widgets.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Session.I.load();
  await Branding.I.loadCached();
  await DutyTracker.I.restoreQueue();
  if (Alerts.firebaseConfigured) FirebaseMessaging.onBackgroundMessage(firebaseBackgroundHandler);
  runApp(const SdiApp());
}

class SdiApp extends StatelessWidget {
  const SdiApp({super.key});
  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: Listenable.merge([Session.I, Branding.I]),
        builder: (context, _) => MaterialApp(
          title: Branding.I.companyName,
          debugShowCheckedModeBanner: false,
          theme: Branding.I.theme(Brightness.light),
          darkTheme: Branding.I.theme(Brightness.dark),
          themeMode: Branding.I.mode,
          home: Session.I.serverUrl.isEmpty
              ? const ServerScreen()
              : !Session.I.loggedIn
                  ? const LoginScreen()
                  : Session.I.mustChangePassword
                      ? const ChangePasswordScreen(forced: true)
                      : const AppShell(),
        ),
      );
}

/// first start: which company server to use (normally preset at build time)
class ServerScreen extends StatefulWidget {
  const ServerScreen({super.key});
  @override
  State<ServerScreen> createState() => _ServerScreenState();
}

class _ServerScreenState extends State<ServerScreen> {
  final c = TextEditingController(text: 'https://');
  bool busy = false;
  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(
          child: ListView(padding: const EdgeInsets.all(24), children: [
            const SizedBox(height: 40),
            Center(child: logo(h: 72)),
            const SizedBox(height: 24),
            Text('Company server', style: Theme.of(context).textTheme.headlineSmall),
            const SizedBox(height: 8),
            const Text('Enter the address your HR team gave you, for example https://hrms.shreedeshik.in'),
            const SizedBox(height: 16),
            TextField(controller: c, keyboardType: TextInputType.url, decoration: const InputDecoration(labelText: 'Server address')),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: busy
                  ? null
                  : () async {
                      final url = c.text.trim();
                      if (!url.startsWith('https://') && !url.startsWith('http://')) {
                        toast(context, 'Start with https://', bad: true);
                        return;
                      }
                      setState(() => busy = true);
                      Session.I.serverUrl = url;
                      try {
                        await Api.I.get('/health');
                        await Session.I.setServer(url);
                        await Branding.I.refresh();
                      } catch (e) {
                        Session.I.serverUrl = '';
                        if (context.mounted) toast(context, 'Server not reachable: $e', bad: true);
                      }
                      if (mounted) setState(() => busy = false);
                    },
              child: Text(busy ? 'Checking…' : 'Continue'),
            ),
          ]),
        ),
      );
}

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final login = TextEditingController();
  final pw = TextEditingController();
  bool busy = false, hide = true;
  @override
  void initState() {
    super.initState();
    Branding.I.refresh();
  }

  Future<void> submit() async {
    setState(() => busy = true);
    try {
      final r = await Api.I.post('/auth/login', {'login': login.text.trim(), 'password': pw.text});
      await Session.I.save(Map<String, dynamic>.from(r as Map));
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message, bad: true);
    }
    if (mounted) setState(() => busy = false);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(
          child: ListView(padding: const EdgeInsets.all(24), children: [
            const SizedBox(height: 32),
            Center(child: logo(h: 80)),
            const SizedBox(height: 12),
            Center(child: Text(Branding.I.companyName, style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800))),
            Center(child: Text(Branding.I.tagline, style: TextStyle(color: Branding.I.muted))),
            const SizedBox(height: 32),
            if (Session.I.expiredMessage != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: Text(Session.I.expiredMessage!, style: TextStyle(color: Branding.I.warning))),
            TextField(controller: login, decoration: const InputDecoration(labelText: 'Employee ID or login', prefixIcon: Icon(Icons.badge_outlined)), textInputAction: TextInputAction.next),
            const SizedBox(height: 12),
            TextField(
              controller: pw,
              obscureText: hide,
              onSubmitted: (_) => submit(),
              decoration: InputDecoration(labelText: 'Password', prefixIcon: const Icon(Icons.lock_outline), suffixIcon: IconButton(icon: Icon(hide ? Icons.visibility : Icons.visibility_off), onPressed: () => setState(() => hide = !hide))),
            ),
            const SizedBox(height: 20),
            FilledButton(onPressed: busy ? null : submit, child: Text(busy ? 'Signing in…' : 'Sign in')),
            const SizedBox(height: 12),
            TextButton(onPressed: () => Session.I.setServer(''), child: Text('Server: ${Session.I.serverUrl} (change)', style: const TextStyle(fontSize: 12))),
          ]),
        ),
      );
}

class ChangePasswordScreen extends StatefulWidget {
  const ChangePasswordScreen({super.key, this.forced = false});
  final bool forced;
  @override
  State<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends State<ChangePasswordScreen> {
  final cur = TextEditingController(), next = TextEditingController(), again = TextEditingController();
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Change password'), automaticallyImplyLeading: !widget.forced),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          if (widget.forced) const Padding(padding: EdgeInsets.only(bottom: 16), child: Text('First login – please choose your own password (at least 10 characters with letters and numbers).')),
          TextField(controller: cur, obscureText: true, decoration: const InputDecoration(labelText: 'Current password')),
          const SizedBox(height: 12),
          TextField(controller: next, obscureText: true, decoration: const InputDecoration(labelText: 'New password')),
          const SizedBox(height: 12),
          TextField(controller: again, obscureText: true, decoration: const InputDecoration(labelText: 'Repeat new password')),
          const SizedBox(height: 20),
          FilledButton(
            onPressed: () async {
              if (next.text != again.text) {
                toast(context, 'New passwords do not match', bad: true);
                return;
              }
              final ok = await run(context, () => Api.I.post('/auth/change-password', {'current': cur.text, 'next': next.text}), 'Password changed');
              if (ok) {
                await Session.I.passwordChanged();
                if (!widget.forced && context.mounted) Navigator.pop(context);
              }
            },
            child: const Text('Save'),
          ),
          if (widget.forced) TextButton(onPressed: Session.I.logout, child: const Text('Log out')),
        ]),
      );
}

/// main app after login: Home · Attendance · Leave · Tasks · More
class AppShell extends StatefulWidget {
  const AppShell({super.key});
  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> with WidgetsBindingObserver {
  int tab = 0;
  Timer? _sync;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _startup();
    _sync = Timer.periodic(const Duration(minutes: 30), (_) => _background());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _sync?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.resumed) _background();
  }

  Future<void> _startup() async {
    await Alerts.I.init();
    await Alerts.I.askPermission();
    await Branding.I.refresh();
    await Alerts.I.initPush();
    await _background();
  }

  /// re-sync reminders and resume duty tracking after the app was closed while punched in
  Future<void> _background() async {
    try {
      await Alerts.I.syncSchedule();
    } catch (_) {}
    try {
      final st = await Api.I.get('/me/today-status');
      final prof = await Api.I.get('/me/profile');
      if (st is Map && st['punchedIn'] == true && st['punchedOut'] != true && prof is Map && prof['gps_consent'] == true) {
        final cfg = await Api.I.get('/gps/config');
        await DutyTracker.I.start(pingIntervalSec: (cfg as Map)['pingIntervalSec'] as int?);
      } else if (DutyTracker.I.active) {
        await DutyTracker.I.flush();
        await DutyTracker.I.stop();
      }
      await DutyTracker.I.flush();
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final pages = [const HomeScreen(), const AttendanceScreen(), const LeaveScreen(), const TasksScreen(), const MoreScreen()];
    return Scaffold(
      body: SafeArea(child: IndexedStack(index: tab, children: pages)),
      bottomNavigationBar: NavigationBar(
        selectedIndex: tab,
        onDestinationSelected: (i) => setState(() => tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: 'Home'),
          NavigationDestination(icon: Icon(Icons.calendar_month_outlined), selectedIcon: Icon(Icons.calendar_month), label: 'Attendance'),
          NavigationDestination(icon: Icon(Icons.beach_access_outlined), selectedIcon: Icon(Icons.beach_access), label: 'Leave'),
          NavigationDestination(icon: Icon(Icons.task_alt_outlined), selectedIcon: Icon(Icons.task_alt), label: 'Tasks'),
          NavigationDestination(icon: Icon(Icons.menu), label: 'More'),
        ],
      ),
    );
  }
}
