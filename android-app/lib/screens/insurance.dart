import 'package:flutter/material.dart';
import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';
import 'package:image_picker/image_picker.dart';
import 'package:open_filex/open_filex.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';
import 'mydetails.dart';

String _tr(String hi, String en) => L.lang.value == 'en' ? en : hi;
Future<void> _call(String? n) async { final d = (n ?? '').replaceAll(RegExp(r'[^\d+]'), ''); if (d.isNotEmpty) await launchUrl(Uri(scheme: 'tel', path: d)); }

/// Reads name, date of birth and Aadhaar number from a photo of an Aadhaar card – ON THE PHONE (Google ML Kit, offline).
/// The photo and the text never leave the phone; the person checks the values before saving.
Future<Map<String, String>?> scanAadhaar(BuildContext context) async {
  final src = await showModalBottomSheet<ImageSource>(context: context, builder: (c) => SafeArea(child: Wrap(children: [
    ListTile(leading: const Icon(Icons.photo_camera), title: Text(_tr('Camera se photo lo', 'Take a photo')), onTap: () => Navigator.pop(c, ImageSource.camera)),
    ListTile(leading: const Icon(Icons.photo_library), title: Text(_tr('Gallery se chuno', 'Choose from gallery')), onTap: () => Navigator.pop(c, ImageSource.gallery)),
  ])));
  if (src == null) return null;
  final x = await ImagePicker().pickImage(source: src, imageQuality: 90, maxWidth: 2000);
  if (x == null) return null;
  final rec = TextRecognizer(script: TextRecognitionScript.latin);
  try {
    final res = await rec.processImage(InputImage.fromFilePath(x.path));
    final text = res.text; final out = <String, String>{};
    final num = RegExp(r'(?<!\d)(\d{4})\s?(\d{4})\s?(\d{4})(?!\d)').firstMatch(text);
    if (num != null) out['aadhaar'] = '${num.group(1)}${num.group(2)}${num.group(3)}';
    final dob = RegExp(r'(\d{2})[/\-.](\d{2})[/\-.](\d{4})').firstMatch(text);
    if (dob != null) { out['date_of_birth'] = '${dob.group(3)}-${dob.group(2)}-${dob.group(1)}'; }
    else { final y = RegExp(r'(?:Year of Birth|YOB)\s*[:\-]?\s*(\d{4})', caseSensitive: false).firstMatch(text); if (y != null) out['date_of_birth'] = '${y.group(1)}-01-01'; }
    final lines = text.split('\n').map((l) => l.trim()).toList();
    final di = lines.indexWhere((l) => RegExp(r'DOB|Birth|\d{2}[/\-.]\d{2}[/\-.]\d{4}', caseSensitive: false).hasMatch(l));
    for (var i = (di > 0 ? di : lines.length) - 1; i >= 0; i--) {
      final l = lines[i];
      if (RegExp(r"^[A-Za-z][A-Za-z .']{2,40}$").hasMatch(l) && !RegExp(r'government|india|father|husband|male|female|address|enrol', caseSensitive: false).hasMatch(l)) { out['name'] = l; break; }
    }
    if (out.isEmpty && context.mounted) toast(context, _tr('Card padh nahi paye – saaf photo lein ya khud bharein', 'Could not read the card – take a clearer photo or type it'), error: true);
    return out;
  } catch (e) {
    if (context.mounted) toast(context, e.toString(), error: true); return null;
  } finally { await rec.close(); }
}

/// "Meri Insurance": how complete my details are, my policy e-card, PDF, helplines, what to do at a hospital, report a mistake to HR.
class MyInsurancePage extends StatefulWidget { const MyInsurancePage({super.key}); @override State<MyInsurancePage> createState() => _MIState(); }
class _MIState extends State<MyInsurancePage> {
  int k = 0;
  Future<Map> _load() async {
    final r = await Future.wait([Api.I.get('/me/profile-completeness'), Api.I.get('/me/family-insurance'), Api.I.get('/insurance/guide'), Api.I.get('/me/insurance/corrections')]);
    return {'c': r[0], 'd': r[1], 'g': r[2], 'fix': r[3]};
  }
  Future<void> _pdf(Map p) async {
    try { final path = await Api.I.download('/files/${p['file_id']}', 'Policy-${p['policy_no']}.pdf'); await OpenFilex.open(path); }
    catch (_) { await launchUrl(Uri.parse(Api.I.fileUrl(p['file_id'])), mode: LaunchMode.externalApplication); }
  }
  Future<void> _fix([Map? p]) async {
    final t = TextEditingController();
    final msg = await showDialog<String>(context: context, builder: (d) => AlertDialog(title: Text(_tr('HR ko batayein kya galat hai', 'Tell HR what is wrong')),
      content: TextField(controller: t, maxLines: 4, decoration: InputDecoration(hintText: _tr('Jaise: meri beti ka naam policy me nahi hai', 'e.g. my daughter is missing from the policy'))),
      actions: [TextButton(onPressed: () => Navigator.pop(d), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(d, t.text.trim()), child: Text(_tr('HR ko bhejein', 'Send to HR')))]));
    if (msg == null || msg.isEmpty) return;
    try { await Api.I.post('/me/insurance/correction', {if (p != null) 'policy_id': p['id'], 'message': msg}); if (mounted) { toast(context, _tr('HR ko bhej diya ✓', 'Sent to HR ✓')); setState(() => k++); } }
    catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  Future<void> _details() async {
    try { final p = Map<String, dynamic>.from(await Api.I.get('/me/profile')); if (!mounted) return; await Navigator.push(context, MaterialPageRoute(builder: (_) => MyDetailsPage(profile: p))); if (mounted) setState(() => k++); }
    catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  Future<void> _family() async { await Navigator.push(context, MaterialPageRoute(builder: (_) => const MyFamilyPage())); if (mounted) setState(() => k++); }

  Widget _card(Map p) => Container(margin: const EdgeInsets.only(bottom: 12), padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), gradient: const LinearGradient(colors: [Color(0xFFE06A37), Color(0xFF8E2E12)], begin: Alignment.topLeft, end: Alignment.bottomRight)),
    child: DefaultTextStyle(style: const TextStyle(color: Colors.white, fontSize: 13.5, height: 1.4), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [const Icon(Icons.health_and_safety, color: Colors.white), const SizedBox(width: 8), Expanded(child: Text('${p['insurer']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
        Container(padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3), decoration: BoxDecoration(color: Colors.white24, borderRadius: BorderRadius.circular(20)),
          child: Text(p['status'] == 'expired' ? _tr('khatam', 'expired') : p['status'] == 'renew_soon' ? _tr('jaldi renew', 'renew soon') : _tr('chalu', 'active'), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)))]),
      const SizedBox(height: 10),
      Text(_tr('Policy number', 'Policy number'), style: const TextStyle(fontSize: 11.5, color: Colors.white70)),
      SelectableText('${p['policy_no']}', style: const TextStyle(color: Colors.white, fontSize: 21, fontWeight: FontWeight.w800, letterSpacing: 1)),
      const SizedBox(height: 6),
      Text('${_tr('Valid', 'Valid')}: ${dmy(p['start_date'])} → ${dmy(p['end_date'])}'),
      Text('${_tr('Cover', 'Cover')}: ${p['sum_insured'] ?? '—'}${p['plan'] != null ? ' · ${p['plan']}' : ''}'),
      Text('${_tr('Kaun covered hai', 'Covered')}: ${List.from(p['members']).map((m) => '${m['name']} (${L.t('${m['relation']}')})').join(', ')}'),
      if (p['tpa_name'] != null || p['tpa_phone'] != null) Text('TPA: ${p['tpa_name'] ?? ''} ${p['tpa_phone'] ?? ''}'),
      const SizedBox(height: 10),
      Wrap(spacing: 8, runSpacing: 8, children: [
        if (p['file_id'] != null) _btn(Icons.picture_as_pdf, _tr('Policy PDF', 'Policy PDF'), () => _pdf(p)),
        if (p['tpa_phone'] != null) _btn(Icons.call, _tr('Cashless helpline', 'Cashless helpline'), () => _call(p['tpa_phone'])),
        if (p['insurer_contact_phone'] != null) _btn(Icons.support_agent, _tr('Insurance company', 'Insurance company'), () => _call(p['insurer_contact_phone'])),
        _btn(Icons.report_outlined, _tr('Galti hai?', 'Something wrong?'), () => _fix(p)),
      ]),
    ])));
  Widget _btn(IconData i, String l, VoidCallback f) => OutlinedButton.icon(onPressed: f, icon: Icon(i, size: 18, color: Colors.white), label: Text(l, style: const TextStyle(color: Colors.white)),
    style: OutlinedButton.styleFrom(side: const BorderSide(color: Colors.white70), minimumSize: const Size(0, 44)));

  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(_tr('Meri Insurance', 'My Insurance'))),
    body: Loader<Map>(key: ValueKey(k), load: _load, builder: (c, d, reload) {
      final comp = Map.from(d['c']); final pols = List.from(d['d']['policies']); final g = Map.from(d['g']); final fixes = List.from(d['fix']);
      final pct = (comp['percent'] ?? 0) as num; final todo = List.from(comp['items'] ?? []).where((i) => i['status'] != 'done').toList();
      final steps = List<String>.from((L.lang.value == 'en' ? g['steps_en'] : g['steps_hi']) ?? []);
      return RefreshIndicator(onRefresh: () async => setState(() => k++), child: ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 40), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [Expanded(child: Text(_tr('Meri details', 'My details'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))), Text('$pct% ${_tr('puri', 'done')}', style: TextStyle(fontWeight: FontWeight.w800, color: pct >= 100 ? Brand.ok : Brand.orange))]),
          const SizedBox(height: 8), ClipRRect(borderRadius: BorderRadius.circular(8), child: LinearProgressIndicator(value: pct / 100, minHeight: 10, color: pct >= 100 ? Brand.ok : Brand.orange, backgroundColor: Colors.black12)),
          if (todo.isNotEmpty) ...[const SizedBox(height: 10), Wrap(spacing: 6, runSpacing: 6, children: [for (final i in todo) Chip(
            avatar: Icon(i['status'] == 'pending' ? Icons.hourglass_top : Icons.error_outline, size: 16, color: i['status'] == 'pending' ? Brand.warn : Brand.err),
            label: Text('${L.lang.value == 'en' ? i['en'] : i['hi']}${i['status'] == 'pending' ? ' · HR' : ''}', style: const TextStyle(fontSize: 12.5)))])],
          if (pct < 100) Padding(padding: const EdgeInsets.only(top: 10), child: Row(children: [
            Expanded(child: FilledButton.icon(onPressed: _details, icon: const Icon(Icons.edit), label: Text(_tr('Details bharein', 'Fill details')))), const SizedBox(width: 8),
            Expanded(child: OutlinedButton.icon(onPressed: _family, icon: const Icon(Icons.family_restroom), label: Text(_tr('Parivar', 'Family'))))])),
        ]))),
        const SizedBox(height: 6),
        for (final p in pols) _card(p),
        if (pols.isEmpty) Card(child: ListTile(leading: const Icon(Icons.info_outline), title: Text(_tr('Abhi koi health policy nahi hai – HR add karega.', 'No health policy yet – HR will add it.')))),
        Card(child: ExpansionTile(initiallyExpanded: pols.isNotEmpty, leading: const IconBox(Icons.local_hospital, Brand.err, size: 38), title: Text(_tr('Hospital me kya karein', 'At the hospital – what to do'), style: const TextStyle(fontWeight: FontWeight.w800)),
          childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 14), children: [
            for (var i = 0; i < steps.length; i++) Padding(padding: const EdgeInsets.only(bottom: 8), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              CircleAvatar(radius: 12, backgroundColor: Brand.orange, child: Text('${i + 1}', style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700))), const SizedBox(width: 10), Expanded(child: Text(steps[i]))])),
            if (g['hr_phone'] != null) Align(alignment: Alignment.centerLeft, child: FilledButton.icon(onPressed: () => _call(g['hr_phone']), icon: const Icon(Icons.call), label: Text('${g['hr_name'] ?? 'HR'}: ${g['hr_phone']}'))),
          ])),
        OutlinedButton.icon(onPressed: () => _fix(), icon: const Icon(Icons.report_outlined), label: Text(_tr('Insurance me galti hai? HR ko batayein', 'Mistake in insurance? Tell HR'))),
        if (fixes.isNotEmpty) ...[Padding(padding: const EdgeInsets.fromLTRB(4, 16, 4, 6), child: Text(_tr('Meri sudhar requests', 'My correction requests'), style: const TextStyle(fontWeight: FontWeight.w800))),
          for (final f in fixes) Card(child: ListTile(title: Text('${f['body']}'), subtitle: Text('${dmy(f['created_at'])}${f['reply'] != null ? '\nHR: ${f['reply']}' : ''}'), trailing: chip('${f['status']}')))],
      ]))]));
    }));
}
