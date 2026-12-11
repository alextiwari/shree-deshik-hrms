import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/session.dart';
import '../core/theme.dart';
import 'common.dart';
import 'onboarding.dart';
import '../core/lang.dart';

/// Login: first time → Employee ID + password. Next time → "Namaste, <name>" with photo + fingerprint, or password.
class LoginScreen extends StatefulWidget { const LoginScreen({super.key}); @override State<LoginScreen> createState() => _S(); }
class _S extends State<LoginScreen> {
  final id = TextEditingController(), pw = TextEditingController(), srv = TextEditingController(text: Api.I.server);
  bool busy = false, showSrv = false, switched = false;
  String? helpPhone, helpTel;
  Future<void> loadHelp() async { try { final r = Map.from(await Api.I.get('/public/login-support')); if (mounted) setState(() { helpPhone = r['phone']; helpTel = r['tel']; }); } catch (_) {} }
  Session get s => Session.I;
  bool get returning => s.known && !switched;

  @override void initState() { super.initState(); loadHelp(); if (s.login != null) id.text = s.login!; if (returning && s.fingerprintOn) WidgetsBinding.instance.addPostFrameCallback((_) => fingerprint()); }

  Future<void> fingerprint() async {
    setState(() => busy = true);
    try { if (await s.fingerprintLogin()) await afterLogin(null); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }
  Future<void> login() async {
    if (id.text.trim().isEmpty || pw.text.isEmpty) { toast(context, L.t('Enter your Employee ID and password'), error: true); return; }
    setState(() => busy = true);
    try {
      if (srv.text.trim() != Api.I.server) { await Api.I.setServer(srv.text.trim()); await Brand.load(); }
      dynamic r;
      try { r = await Api.I.post('/auth/login', {'email': id.text.trim(), 'password': pw.text}); }
      catch (e) {
        // two-step login: ask the 6-digit code from the authenticator app and try again
        if (!e.toString().contains('authenticator') || !mounted) rethrow;
        final code = await askReason(context, title: L.t('6-digit code'), hint: L.t('Code from your authenticator app'), icon: Icons.verified_user_outlined);
        if (code == null || code.trim().isEmpty) return;
        r = await Api.I.post('/auth/login', {'email': id.text.trim(), 'password': pw.text, 'otp': code.trim()});
      }
      await Api.I.setToken(r['token']); await afterLogin(pw.text);
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }
  Future<void> afterLogin(String? password) async {
    final me = Map<String, dynamic>.from(await Api.I.get('/auth/me'));
    if (switched || (s.code != null && s.code != me['employee']?['employee_code'])) { await s.forget(); }
    await s.remember(me, id.text.trim().isEmpty ? (me['employee']?['employee_code'] ?? me['email']) : id.text.trim());
    if (!mounted) return;
    Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => Onboarding(me: me, password: password)));
  }

  Future<void> forgot() async {
    if (s.fingerprintOn && returning) {
      final a = TextEditingController(), b = TextEditingController();
      final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(L.t('Set a new password'), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 4),
        const Text('Your fingerprint confirms it is you – the old password is not needed. (कम से कम 10 अक्षर, अक्षर + अंक)', style: TextStyle(fontSize: 12.5)), const SizedBox(height: 14),
        PasswordField(controller: a, label: 'New password', action: TextInputAction.next), const SizedBox(height: 10), PasswordField(controller: b, label: 'Confirm new password'), const SizedBox(height: 16),
        FilledButton.icon(onPressed: () => Navigator.pop(c, true), icon: const Icon(Icons.fingerprint), label: Text(L.t('Confirm with fingerprint')))])));
      if (ok != true) return;
      if (a.text != b.text) { if (mounted) toast(context, L.t('Both passwords must match'), error: true); return; }
      try { await s.setPasswordWithFingerprint(a.text); if (mounted) toast(context, L.t('New password saved ✓')); await afterLogin(null); } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
      return;
    }
    final who = TextEditingController(text: id.text);
    final send = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Forgot password?'), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 4),
      Text(L.t('आपके registered email पर 6 अंकों का code आएगा। Email नहीं है तो HR को request जाएगी।'), style: const TextStyle(fontSize: 12.5)), const SizedBox(height: 14),
      TextField(controller: who, decoration: InputDecoration(labelText: L.t('Employee ID / mobile / email'), prefixIcon: const Icon(Icons.badge_outlined))), const SizedBox(height: 16),
      FilledButton.icon(onPressed: () => Navigator.pop(c, true), icon: const Icon(Icons.send), label: Text(L.t('Send code')))])));
    if (send != true || who.text.trim().isEmpty) return;
    Map r;
    try { r = Map.from(await Api.I.post('/auth/forgot-password', {'login': who.text.trim()})); } catch (e) { if (mounted) toast(context, e.toString(), error: true); return; }
    if (!mounted) return;
    if (r['channel'] != 'email') { toast(context, L.t('Request sent to HR. You will get a new temporary password from HR.')); return; }
    final code = TextEditingController(), a = TextEditingController(), b = TextEditingController();
    while (mounted) {
      final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(L.t('Enter the code'), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 4),
        Text('${L.t('Code sent to')} ${r['sent_to'] ?? ''} – ${L.t('valid for 10 minutes')}', style: const TextStyle(fontSize: 12.5)), const SizedBox(height: 14),
        TextField(controller: code, keyboardType: TextInputType.number, maxLength: 6, textAlign: TextAlign.center, style: const TextStyle(fontSize: 24, letterSpacing: 8, fontWeight: FontWeight.w800), decoration: const InputDecoration(counterText: '', hintText: '••••••')),
        const SizedBox(height: 10), PasswordField(controller: a, label: 'New password', action: TextInputAction.next), const SizedBox(height: 10), PasswordField(controller: b, label: 'Confirm new password'), const SizedBox(height: 16),
        FilledButton.icon(onPressed: () => Navigator.pop(c, true), icon: const Icon(Icons.lock_reset), label: Text(L.t('Set new password')))])));
      if (ok != true) return;
      if (a.text != b.text) { toast(context, L.t('Both passwords must match'), error: true); continue; }
      try { await Api.I.post('/auth/reset-with-code', {'login': who.text.trim(), 'code': code.text.trim(), 'new_password': a.text}); if (mounted) { toast(context, L.t('Password changed ✓ – log in now')); setState(() => id.text = who.text.trim()); } return; }
      catch (e) { if (mounted) toast(context, e.toString(), error: true); }
    }
  }

  @override Widget build(BuildContext c) {
    final t = Theme.of(c); final mq = MediaQuery.of(c);
    final header = Container(width: double.infinity, decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Brand.navy, Brand.navy2, Brand.navy3])),
      padding: EdgeInsets.fromLTRB(24, mq.padding.top + (returning ? 36 : 56), 24, returning ? 70 : 44),
      child: Column(children: [
        ClipRRect(borderRadius: BorderRadius.circular(returning ? 16 : 22), child: Container(color: Colors.white, padding: const EdgeInsets.all(8), child: Image.asset('assets/logo.png', width: returning ? 46 : 70, height: returning ? 46 : 70))),
        const SizedBox(height: 12), Text(Brand.company.toUpperCase(), textAlign: TextAlign.center, style: TextStyle(color: Colors.white, fontSize: returning ? 16 : 20, fontWeight: FontWeight.w800, letterSpacing: 1)),
        const SizedBox(height: 2), Text(Brand.tagline, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white60, fontSize: 9.5, letterSpacing: 2)),
        if (!returning) ...[const SizedBox(height: 10), Container(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4), decoration: BoxDecoration(color: Colors.white.withValues(alpha: .14), borderRadius: BorderRadius.circular(20)), child: const Text('SDI HRMS · Employee', style: TextStyle(color: Colors.white, fontSize: 11.5)))],
      ]));
    final form = Container(decoration: BoxDecoration(color: t.colorScheme.surface, borderRadius: const BorderRadius.vertical(top: Radius.circular(28))), padding: const EdgeInsets.fromLTRB(22, 0, 22, 24),
      child: Constrained(max: 460, child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (returning) ...[
          Transform.translate(offset: const Offset(0, -46), child: Center(child: Avatar(name: s.name ?? '', file: s.photo, size: 96, ring: t.colorScheme.surface))),
          Transform.translate(offset: const Offset(0, -36), child: Column(children: [
            Text('Namaste, ${(s.name ?? '').split(' ').first} 👋', textAlign: TextAlign.center, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
            Text([s.code, if ((s.designation ?? '').isNotEmpty) s.designation].join(' · '), style: TextStyle(color: t.colorScheme.onSurfaceVariant, fontSize: 13)),
            if (s.fingerprintOn) ...[const SizedBox(height: 18),
              InkWell(borderRadius: BorderRadius.circular(26), onTap: busy ? null : fingerprint, child: Container(width: 78, height: 78, decoration: BoxDecoration(color: Brand.orange.withValues(alpha: .12), borderRadius: BorderRadius.circular(26)), child: const Icon(Icons.fingerprint, size: 46, color: Brand.orange))),
              const SizedBox(height: 8), Text(L.t('Touch to login with fingerprint'), style: TextStyle(fontWeight: FontWeight.w700)),
              Text(L.t('या Face unlock / phone lock से'), style: TextStyle(fontSize: 11.5, color: t.colorScheme.onSurfaceVariant)),
              const SizedBox(height: 14), Row(children: [const Expanded(child: Divider()), Padding(padding: const EdgeInsets.symmetric(horizontal: 10), child: Text('OR', style: TextStyle(fontSize: 11, color: t.colorScheme.onSurfaceVariant))), const Expanded(child: Divider())])],
          ])),
        ] else ...[const SizedBox(height: 24), Text(L.t('Welcome 👋'), style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800)),
          Text(L.t('अपनी Employee ID / email से login करें'), style: TextStyle(color: t.colorScheme.onSurfaceVariant)), const SizedBox(height: 18),
          TextField(controller: id, textInputAction: TextInputAction.next, autocorrect: false, decoration: InputDecoration(labelText: L.t('Employee ID / mobile / email / name'), hintText: 'SDI-0004', prefixIcon: Icon(Icons.badge_outlined))), const SizedBox(height: 12)],
        Transform.translate(offset: Offset(0, returning ? -24 : 0), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          PasswordField(controller: pw, label: returning ? L.t('Password डालें') : 'Password', action: TextInputAction.done, onSubmit: login),
          Align(alignment: Alignment.centerRight, child: TextButton(onPressed: forgot, child: Text(L.t('Forgot password?')))),
          FilledButton(onPressed: busy ? null : login, child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [Text(busy ? 'Please wait…' : 'Login'), if (!busy) ...[const SizedBox(width: 8), const Icon(Icons.arrow_forward, size: 19)]])),
          if (returning) TextButton(onPressed: () => setState(() { switched = true; id.clear(); pw.clear(); }), child: Text('Not ${(s.name ?? '').split(' ').first}? Switch account')),
          if (helpPhone != null && helpTel != null && helpTel!.isNotEmpty) TextButton.icon(onPressed: () => launchUrl(Uri(scheme: 'tel', path: helpTel)), icon: const Icon(Icons.call, size: 16),
            label: Text('${L.lang.value == 'en' ? 'Trouble logging in? Call' : 'Login me dikkat? Call karein'}: $helpPhone', textAlign: TextAlign.center)),
          TextButton(onPressed: () => setState(() => showSrv = !showSrv), child: Text(L.t('Server settings'), style: TextStyle(fontSize: 12, color: t.colorScheme.onSurfaceVariant))),
          if (showSrv) TextField(controller: srv, decoration: InputDecoration(labelText: L.t('Server URL'), hintText: 'https://sdihrms.com')),
          const SizedBox(height: 6), Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.verified_user_outlined, size: 13, color: t.colorScheme.onSurfaceVariant), const SizedBox(width: 4), Text('Secure login · ${Uri.tryParse(Api.I.server)?.host ?? ''}', style: TextStyle(fontSize: 11.5, color: t.colorScheme.onSurfaceVariant))]),
        ])),
      ])));
    return Scaffold(backgroundColor: Brand.navy, body: LayoutBuilder(builder: (c, box) => SingleChildScrollView(child: ConstrainedBox(constraints: BoxConstraints(minHeight: box.maxHeight), child: IntrinsicHeight(child: Column(children: [header, Expanded(child: form)]))))));
  }
}
