import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';
import 'shell.dart';

class LoginScreen extends StatefulWidget { const LoginScreen({super.key}); @override State<LoginScreen> createState() => _S(); }
class _S extends State<LoginScreen> {
  final id = TextEditingController(), pw = TextEditingController(), srv = TextEditingController(text: Api.I.server); bool busy = false, showSrv = false;
  Future<void> login() async {
    setState(() => busy = true);
    try {
      if (srv.text.trim() != Api.I.server) { await Api.I.setServer(srv.text.trim()); await Brand.load(); }
      final r = await Api.I.post('/auth/login', {'email': id.text.trim(), 'password': pw.text});
      await Api.I.setToken(r['token']);
      if (mounted) Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const Shell()));
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }
  @override Widget build(BuildContext c) {
    final t = Theme.of(c);
    return Scaffold(body: ListView(padding: EdgeInsets.zero, children: [
      Container(padding: const EdgeInsets.fromLTRB(24, 72, 24, 48), color: t.colorScheme.secondary, child: Column(children: [
        ClipRRect(borderRadius: BorderRadius.circular(16), child: Container(color: Colors.white, padding: const EdgeInsets.all(8), child: Image.asset('assets/logo.png', width: 64, height: 64))),
        const SizedBox(height: 14), Text(Brand.company, style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w700)),
        Text(Brand.tagline, style: const TextStyle(color: Colors.white70, fontSize: 10, letterSpacing: 2))])),
      Padding(padding: const EdgeInsets.all(24), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Text('Employee login', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700)), const SizedBox(height: 16),
        TextField(controller: id, decoration: const InputDecoration(labelText: 'Employee ID or email', hintText: 'SDI-0006')), const SizedBox(height: 12),
        TextField(controller: pw, obscureText: true, decoration: const InputDecoration(labelText: 'Password')), const SizedBox(height: 20),
        FilledButton(onPressed: busy ? null : login, child: Text(busy ? 'Signing in…' : 'LOGIN')),
        TextButton(onPressed: () => setState(() => showSrv = !showSrv), child: const Text('Server settings')),
        if (showSrv) TextField(controller: srv, decoration: const InputDecoration(labelText: 'Server URL', hintText: 'https://hrms.yourcompany.com')),
      ])),
    ]));
  }
}
