import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:local_auth/local_auth.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';
import '../core/lang.dart';

/// (3) Salary advance / loan request.
class AdvancePage extends StatefulWidget { const AdvancePage({super.key}); @override State<AdvancePage> createState() => _AdvState(); }
class _AdvState extends State<AdvancePage> {
  int k = 0;
  Future<void> ask() async {
    final amt = TextEditingController(), why = TextEditingController(); String kind = 'advance'; int inst = 1;
    final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Advance / loan माँगें'), style: TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
      Wrap(spacing: 6, children: [ChoiceChip(label: Text(L.t('Advance')), selected: kind == 'advance', onSelected: (_) => set(() => kind = 'advance')), ChoiceChip(label: Text(L.t('Loan')), selected: kind == 'loan', onSelected: (_) => set(() => kind = 'loan'))]),
      const SizedBox(height: 10), TextField(controller: amt, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('कितने रुपये (₹)'))),
      const SizedBox(height: 10), Row(children: [Text(L.t('कितनी किस्त में कटे: ')), DropdownButton<int>(value: inst, items: [for (final i in [1, 2, 3, 4, 6, 9, 12]) DropdownMenuItem(value: i, child: Text('$i'))], onChanged: (v) => set(() => inst = v ?? 1))]),
      TextField(controller: why, maxLines: 2, decoration: InputDecoration(labelText: L.t('किस लिए'), suffixIcon: MicButton(controller: why))), const SizedBox(height: 14),
      FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(L.t('Request भेजें'))),
    ]))));
    if (ok != true) return;
    try { await Api.I.post('/me/advance-requests', {'kind': kind, 'amount': num.tryParse(amt.text) ?? 0, 'installments': inst, 'reason': why.text.trim()}); if (mounted) { toast(context, L.t('Request भेज दी ✓ – Accountant देखेंगे')); setState(() => k++); } }
    catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Advance / Loan'))), floatingActionButton: FloatingActionButton.extended(onPressed: ask, icon: const Icon(Icons.currency_rupee), label: Text(L.t('माँगें'))),
    body: Loader<List>(key: ValueKey(k), load: () async => List.from(await Api.I.get('/me/advance-requests')), builder: (c, d, _) => d.isEmpty ? ListView(children: [SizedBox(height: 100), Center(child: Text(L.t('अभी कोई request नहीं')))]) : ListView(padding: const EdgeInsets.all(12), children: [
      for (final r in d) Card(child: ListTile(title: Text('${r['kind'] == 'loan' ? 'Loan' : 'Advance'} ${inr(r['amount'])} · ${r['installments']} किस्त'), subtitle: Text('${r['reason']}\n${dmy(r['created_at'])}${r['decision_note'] != null ? ' · ${r['decision_note']}' : ''}'), isThreeLine: true, trailing: chip('${r['status']}')))])));
}

/// (6) Help / complaint / suggestion box (can be anonymous).
class HelpPage extends StatefulWidget { const HelpPage({super.key}); @override State<HelpPage> createState() => _HelpState(); }
class _HelpState extends State<HelpPage> {
  int k = 0;
  static const cats = {'salary': 'Salary', 'attendance': 'हाज़िरी', 'safety': 'Safety', 'behaviour': 'व्यवहार', 'facility': 'सुविधा', 'app': 'App', 'suggestion': '💡 सुझाव', 'other': 'अन्य'};
  Future<void> add() async {
    final sub = TextEditingController(), body = TextEditingController(); String cat = 'other'; bool anon = false;
    final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('अपनी बात लिखें'), style: TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
      Wrap(spacing: 6, runSpacing: 6, children: [for (final e in cats.entries) ChoiceChip(label: Text(L.t(e.value)), selected: cat == e.key, onSelected: (_) => set(() => cat = e.key))]),
      const SizedBox(height: 10), TextField(controller: sub, decoration: InputDecoration(labelText: L.t('विषय'), suffixIcon: MicButton(controller: sub))),
      const SizedBox(height: 10), TextField(controller: body, maxLines: 4, decoration: InputDecoration(labelText: L.t('पूरी बात'), suffixIcon: MicButton(controller: body))),
      SwitchListTile(contentPadding: EdgeInsets.zero, value: anon, onChanged: (v) => set(() => anon = v), title: Text(L.t('बिना नाम के भेजें')), subtitle: Text(L.t('Management को आपका नाम नहीं दिखेगा'))),
      FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(L.t('भेजें'))),
    ]))));
    if (ok != true) return;
    try { await Api.I.post('/me/complaints', {'category': cat, 'subject': sub.text.trim(), 'body': body.text.trim(), 'anonymous': anon}); if (mounted) { toast(context, L.t('भेज दिया ✓')); setState(() => k++); } }
    catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('मदद / शिकायत / सुझाव'))), floatingActionButton: FloatingActionButton.extended(onPressed: add, icon: const Icon(Icons.edit), label: Text(L.t('लिखें'))),
    body: Loader<List>(key: ValueKey(k), load: () async => List.from(await Api.I.get('/me/complaints')), builder: (c, d, _) => d.isEmpty ? ListView(children: [SizedBox(height: 100), Center(child: Text(L.t('कोई भी परेशानी या सुझाव हो तो लिखें')))]) : ListView(padding: const EdgeInsets.all(12), children: [
      for (final r in d) Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [Expanded(child: Text('${r['subject']}', style: const TextStyle(fontWeight: FontWeight.w700))), chip('${r['status']}')]),
        Text('${r['body']}'), if (r['reply'] != null) Container(margin: const EdgeInsets.only(top: 8), padding: const EdgeInsets.all(8), decoration: BoxDecoration(color: Brand.ok.withValues(alpha: .1), borderRadius: BorderRadius.circular(8)), child: Text('जवाब: ${r['reply']}')),
      ])))])));
}

/// (21) Company rules / safety / training — read and confirm.
class RulesPage extends StatefulWidget { const RulesPage({super.key}); @override State<RulesPage> createState() => _RulesState(); }
class _RulesState extends State<RulesPage> {
  int k = 0;
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Company नियम और training'))),
    body: Loader<List>(key: ValueKey(k), load: () async => List.from(await Api.I.get('/me/policies')), builder: (c, d, _) => ListView(padding: const EdgeInsets.all(12), children: [
      for (final p in d) Card(child: ExpansionTile(initiallyExpanded: p['acked_at'] == null && p['require_ack'] == true, leading: Icon(p['acked_at'] != null ? Icons.verified : Icons.menu_book, color: p['acked_at'] != null ? Brand.ok : Brand.orange),
        title: Text('${p['title']}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text(p['acked_at'] != null ? '${L.t('Read')} ✓ ${dmy(p['acked_at'])} · ${L.t('Version')} ${p['version']}' : '${L.t('पढ़कर confirm करें')} · ${L.t('Version')} ${p['version']}${p['last_read_version'] != null ? ' (${L.t('updated')})' : ''}'),
        childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 14), children: [Text('${(L.lang.value == 'hi' ? p['body_hi'] : L.lang.value == 'gu' ? p['body_gu'] : null) ?? p['body']}', style: const TextStyle(fontSize: 15, height: 1.5)), const SizedBox(height: 10),
          if (p['file_id'] != null) TextButton.icon(onPressed: () => launchUrl(Uri.parse(Api.I.fileUrl('${p['file_id']}')), mode: LaunchMode.externalApplication), icon: const Icon(Icons.picture_as_pdf), label: Text(L.t('Open policy PDF'))),
          if (p['acked_at'] == null && p['require_ack'] == true) FilledButton.icon(onPressed: () async { try { await Api.I.post('/me/policies/${p['id']}/ack'); if (c.mounted) { toast(c, L.t('धन्यवाद ✓')); setState(() => k++); } } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }, icon: const Icon(Icons.check), label: Text(L.t('मैंने पढ़ लिया')))]))])));
}

/// (96) Urgent message: rings until the employee presses "पढ़ लिया".
class Urgent {
  static bool _showing = false; static final _player = AudioPlayer();
  static Future<void> check(BuildContext context) async {
    if (_showing) return;
    List list; try { list = List.from(await Api.I.get('/me/urgent')); } catch (_) { return; }
    if (list.isEmpty || !context.mounted) return;
    _showing = true;
    try { await _player.setReleaseMode(ReleaseMode.loop); await _player.play(AssetSource('sounds/custom_ringtone.wav'), volume: 1); } catch (_) {}
    for (final m in list) {
      if (!context.mounted) break;
      await showDialog(context: context, barrierDismissible: false, builder: (c) => AlertDialog(icon: const Icon(Icons.campaign, color: Brand.err, size: 40), title: Text('🚨 ${m['title']}'), content: Text('${m['body']}', style: const TextStyle(fontSize: 16)),
        actions: [FilledButton(onPressed: () async { try { await Api.I.post('/me/urgent/${m['id']}/read'); } catch (_) {} if (c.mounted) Navigator.pop(c); }, child: Text(L.t('पढ़ लिया')))]));
    }
    try { await _player.stop(); } catch (_) {}
    _showing = false;
  }
}

/// (26) App lock: when the app comes back after a minute, ask for fingerprint / phone PIN.
class AppLock {
  static const _store = FlutterSecureStorage(); static bool on = false; static DateTime? _away; static bool _locking = false;
  static Future<void> load() async { on = await _store.read(key: 'app_lock') == '1'; }
  static Future<bool> set(bool v) async {
    if (v && !await _auth(L.t('App lock चालू करने के लिए confirm करें'))) return false;
    on = v; await _store.write(key: 'app_lock', value: v ? '1' : '0'); return true;
  }
  static Future<bool> _auth(String why) async { try { return await LocalAuthentication().authenticate(localizedReason: why, options: const AuthenticationOptions(biometricOnly: false, stickyAuth: true)); } catch (_) { return true; } }
  static void paused() { _away = DateTime.now(); }
  static Future<void> resumed(BuildContext context) async {
    if (!on || _locking || _away == null || DateTime.now().difference(_away!).inSeconds < 60) return;
    _locking = true;
    await Navigator.of(context).push(PageRouteBuilder(opaque: true, pageBuilder: (c, _, __) => const _LockScreen()));
    _locking = false; _away = null;
  }
}
class _LockScreen extends StatefulWidget { const _LockScreen(); @override State<_LockScreen> createState() => _LockState(); }
class _LockState extends State<_LockScreen> {
  @override void initState() { super.initState(); WidgetsBinding.instance.addPostFrameCallback((_) => unlock()); }
  Future<void> unlock() async { if (await AppLock._auth(L.t('SDI HRMS खोलने के लिए fingerprint / PIN')) && mounted) Navigator.pop(context); }
  @override Widget build(BuildContext c) => PopScope(canPop: false, child: Scaffold(backgroundColor: Brand.navy, body: Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
    const Icon(Icons.lock, color: Colors.white, size: 64), const SizedBox(height: 12), Text(L.t('SDI HRMS locked'), style: TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w800)),
    const SizedBox(height: 20), FilledButton.icon(onPressed: unlock, icon: const Icon(Icons.fingerprint), label: Text(L.t('Unlock')))]))));
}
