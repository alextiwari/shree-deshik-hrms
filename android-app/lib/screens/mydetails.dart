import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';
import 'insurance.dart';
import 'birthdays.dart';

/// Employee edits own details (contact, bank, PAN, Aadhaar, date of birth, nickname for login). HR & Accountant are told when bank / ID changes.
class MyDetailsPage extends StatefulWidget { final Map profile; const MyDetailsPage({super.key, required this.profile}); @override State<MyDetailsPage> createState() => _MDState(); }
class _MDState extends State<MyDetailsPage> {
  late final Map p = widget.profile; late final List allowed = List.from(p['self_editable_fields'] ?? []);
  final c = <String, TextEditingController>{}; final nick = TextEditingController(); DateTime? dob; bool busy = false;
  static const sens = ['bank_account', 'pan', 'aadhaar'];
  @override void initState() {
    super.initState();
    for (final f in ['phone', 'email', 'address', 'emergency_contact_name', 'emergency_contact_phone', 'bank_name', 'ifsc', 'bank_account', 'pan', 'aadhaar']) c[f] = TextEditingController(text: sens.contains(f) ? '' : (p[f]?.toString() ?? ''));
    if (p['date_of_birth'] != null) dob = DateTime.tryParse('${p['date_of_birth']}'.substring(0, 10));
    Api.I.get('/auth/me').then((m) { if (mounted) setState(() => nick.text = m['nickname'] ?? ''); }).catchError((_) {});
  }
  Widget f(String k, String label, {TextInputType? kb, String? hint}) => !allowed.contains(k) ? const SizedBox.shrink() : Padding(padding: const EdgeInsets.only(bottom: 10),
    child: TextField(controller: c[k], keyboardType: kb, textCapitalization: ['ifsc', 'pan'].contains(k) ? TextCapitalization.characters : TextCapitalization.none,
      decoration: InputDecoration(labelText: L.t(label), hintText: sens.contains(k) && p[k] != null ? '${L.t('Saved')}: ${p[k]} – ${L.t('type only to change')}' : hint)));
  Future<void> save() async {
    final body = <String, dynamic>{};
    for (final e in c.entries) { if (!allowed.contains(e.key)) continue; final v = e.value.text.trim(); if (sens.contains(e.key)) { if (v.isNotEmpty) body[e.key] = v; } else if (v != (p[e.key]?.toString() ?? '')) body[e.key] = v.isEmpty ? null : v; }
    if (allowed.contains('date_of_birth') && dob != null && ymd(dob!) != '${p['date_of_birth'] ?? ''}'.padRight(10).substring(0, 10)) body['date_of_birth'] = ymd(dob!);
    setState(() => busy = true);
    try {
      const approvalFields = ['bank_name', 'ifsc', 'bank_account', 'pan', 'aadhaar', 'date_of_birth', 'address'];
      final controlled = <String, dynamic>{for (final k in approvalFields) if (body.containsKey(k)) k: body.remove(k)};
      if (body.isNotEmpty) await Api.I.patch('/me/profile', body);
      if (controlled.isNotEmpty) {
        final reason = TextEditingController();
        final why = await showDialog<String>(context: context, builder: (d) => AlertDialog(
          title: Text(L.t('Reason for profile change')),
          content: TextField(controller: reason, maxLines: 3, decoration: InputDecoration(hintText: L.t('Enter why these details need to be changed'))),
          actions: [TextButton(onPressed: () => Navigator.pop(d), child: Text(L.t('Cancel'))),
            FilledButton(onPressed: () => Navigator.pop(d, reason.text.trim()), child: Text(L.t('Submit for HR approval')))],
        ));
        if (why == null || why.isEmpty) { if (mounted) toast(context, L.t('Approval request cancelled'), error: true); return; }
        await Api.I.post('/me/profile-change-requests', {...controlled, 'reason': why});
      }
      await Api.I.post('/me/nickname', {'nickname': nick.text.trim()});
      if (mounted) { toast(context, L.t('Saved ✓')); Navigator.pop(context, true); }
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }
  Widget head(String t) => Padding(padding: const EdgeInsets.fromLTRB(2, 14, 0, 8), child: Text(L.t(t), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: Brand.orange)));
  @override Widget build(BuildContext ctx) => Scaffold(appBar: AppBar(title: Text(L.t('My details'))), body: ListView(padding: const EdgeInsets.all(16), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    head('Login'),
    TextField(controller: nick, decoration: InputDecoration(labelText: L.t('Nickname (for login)'), hintText: 'Alex', helperText: L.t('Login with Employee ID, mobile, email, name or this nickname'))),
    head('Contact'),
    f('phone', 'Mobile', kb: TextInputType.phone), f('email', 'Email', kb: TextInputType.emailAddress), f('address', 'Address'),
    f('emergency_contact_name', 'Emergency contact'), f('emergency_contact_phone', 'Emergency phone', kb: TextInputType.phone),
    if (allowed.contains('date_of_birth')) ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.cake_outlined), title: Text(L.t('Date of birth')), subtitle: Text(dob == null ? '—' : dmy(ymd(dob!))),
      onTap: () async { final d = await showDatePicker(context: ctx, initialDate: dob ?? DateTime(1995), firstDate: DateTime(1940), lastDate: DateTime.now()); if (d != null) setState(() => dob = d); }),
    head('Bank & IDs'),
    Text(L.t('Bank, ID, DOB और address बदलाव HR approval के बाद लागू होंगे।'), style: const TextStyle(fontSize: 12)), const SizedBox(height: 8),
    f('bank_name', 'Bank name'), f('ifsc', 'IFSC', hint: 'SBIN0001234'), f('bank_account', 'Account number', kb: TextInputType.number), f('pan', 'PAN', hint: 'ABCDE1234F'), f('aadhaar', 'Aadhaar', kb: TextInputType.number, hint: '12 digits'),
    const SizedBox(height: 14), FilledButton.icon(onPressed: busy ? null : save, icon: const Icon(Icons.save), label: Text(L.t('Save'))),
    head('My profile change requests'),
    Loader<List>(load: () async => List.from(await Api.I.get('/me/profile-change-requests')), builder: (context, requests, _) => Column(children: [
      if (requests.isEmpty) Card(child: ListTile(leading: const Icon(Icons.info_outline), title: Text(L.t('No profile change requests yet')))),
      for (final r in requests) Card(child: ListTile(
        leading: Icon(r['status'] == 'approved' ? Icons.check_circle : r['status'] == 'rejected' ? Icons.cancel : Icons.hourglass_top,
          color: r['status'] == 'approved' ? Colors.green : r['status'] == 'rejected' ? Colors.red : Brand.orange),
        title: Text(List.from(r['changed_fields'] ?? []).join(', '), style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text('${r['reason'] ?? ''} · ${r['submitted_at'] ?? ''}${r['decision_comment'] != null ? '\n${r['decision_comment']}' : ''}'),
        trailing: chip('${r['status']}'),
      )),
    ])),
  ]))]));
}

/// Employee's own family members and health insurance (policy PDF opens in the browser).
class MyFamilyPage extends StatefulWidget { const MyFamilyPage({super.key}); @override State<MyFamilyPage> createState() => _MFState(); }
class _MFState extends State<MyFamilyPage> {
  int k = 0;
  Future<void> edit([Map? m]) async {
    final name = TextEditingController(text: m?['name'] ?? ''), aad = TextEditingController(), ph = TextEditingController(text: m?['phone'] ?? ''); String rel = m?['relation'] ?? 'Wife';
    DateTime? dob = m?['date_of_birth'] != null ? DateTime.tryParse('${m!['date_of_birth']}'.substring(0, 10)) : null;
    final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t(m == null ? 'Add family member' : 'Edit family member'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
      OutlinedButton.icon(onPressed: () async { final r = await scanAadhaar(c); if (r == null) return; set(() { if (r['name'] != null && name.text.trim().isEmpty) name.text = r['name']!; if (r['aadhaar'] != null) aad.text = r['aadhaar']!; if (r['date_of_birth'] != null) dob = DateTime.tryParse(r['date_of_birth']!); }); },
        icon: const Icon(Icons.document_scanner_outlined), label: Text(L.lang.value == 'en' ? 'Fill from Aadhaar card photo' : 'आधार कार्ड की फ़ोटो से भरें')),
      Text(L.lang.value == 'en' ? 'The photo is read on this phone only – please check the values.' : 'फ़ोटो सिर्फ़ इसी फ़ोन में पढ़ी जाती है – भरी हुई जानकारी जाँच लें।', style: const TextStyle(fontSize: 11.5, color: Colors.black54)), const SizedBox(height: 8),
      TextField(controller: name, decoration: InputDecoration(labelText: L.t('Name'))),
      Padding(padding: const EdgeInsets.only(top: 10, bottom: 4), child: Text(L.lang.value == 'en' ? 'Relation' : 'रिश्ता', style: const TextStyle(fontWeight: FontWeight.w700))),
      Wrap(spacing: 6, runSpacing: 4, children: [for (final r in const [['Wife', 'पत्नी'], ['Husband', 'पति'], ['Son', 'बेटा'], ['Daughter', 'बेटी'], ['Mother', 'माँ'], ['Father', 'पिता'], ['Brother', 'भाई'], ['Sister', 'बहन'], ['Other', 'अन्य']])
        ChoiceChip(label: Text(L.lang.value == 'en' ? r[0] : '${r[1]} / ${r[0]}'), selected: rel == r[0], onSelected: (_) => set(() => rel = r[0]))]),
      ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.cake_outlined), title: Text(dob == null ? L.t('Date of birth') : dmy(ymd(dob!))), onTap: () async { final d = await showDatePicker(context: c, initialDate: dob ?? DateTime(2000), firstDate: DateTime(1930), lastDate: DateTime.now()); if (d != null) set(() => dob = d); }),
      TextField(controller: aad, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Aadhaar'), hintText: m?['aadhaar'] != null ? '${m!['aadhaar']} – ${L.t('type only to change')}' : '12 digits')),
      TextField(controller: ph, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: L.t('Mobile'))), const SizedBox(height: 14),
      FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(L.t('Save')))]))));
    if (ok != true || name.text.trim().isEmpty) return;
    final b = {'name': name.text.trim(), 'relation': rel, if (dob != null) 'date_of_birth': ymd(dob!), if (aad.text.trim().isNotEmpty) 'aadhaar': aad.text.trim(), 'phone': ph.text.trim().isEmpty ? null : ph.text.trim()};
    try { if (m == null) { await Api.I.post('/me/family', b); } else { await Api.I.patch('/me/family/${m['id']}', b); } if (mounted) setState(() => k++); } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Family & Insurance'))),
    floatingActionButton: FloatingActionButton.extended(onPressed: () => edit(), icon: const Icon(Icons.person_add), label: Text(L.t('Family'))),
    body: Loader<Map>(key: ValueKey(k), load: () async => Map.from(await Api.I.get('/me/family-insurance')), builder: (c, d, _) => ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final p in List.from(d['policies'])) Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [const Icon(Icons.health_and_safety, color: Brand.ok), const SizedBox(width: 8), Expanded(child: Text('${p['insurer']} · ${p['plan'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))),
          chip(p['status'] == 'renew_soon' ? 'renew soon' : '${p['status']}')]),
        const SizedBox(height: 6), Text('${L.t('Policy')}: ${p['policy_no']} · ${p['cover_type'] ?? ''}'),
        Text('${L.t('Valid')}: ${dmy(p['start_date'])} → ${dmy(p['end_date'])}'),
        Text('${L.t('Sum insured')}: ${p['sum_insured'] ?? '—'} · ${L.t('Premium')}: ₹${p['premium'] ?? '—'}'),
        Text('${L.t('Nominee')}: ${p['nominee'] ?? '—'}${p['nominee_share'] != null ? ' (${p['nominee_share']})' : ''}'),
        Text('${L.t('Covered')}: ${List.from(p['members']).map((m) => '${m['name']} (${L.t('${m['relation']}')})').join(', ')}', style: const TextStyle(fontSize: 12.5)),
        if (p['file_id'] != null) Padding(padding: const EdgeInsets.only(top: 8), child: OutlinedButton.icon(onPressed: () => launchUrl(Uri.parse(Api.I.fileUrl(p['file_id'])), mode: LaunchMode.externalApplication), icon: const Icon(Icons.picture_as_pdf), label: Text(L.t('Open policy PDF')))),
      ]))),
      if (List.from(d['policies']).isEmpty) Card(child: ListTile(leading: const Icon(Icons.info_outline), title: Text(L.t('No health policy yet – HR will add it.')))),
      Padding(padding: const EdgeInsets.fromLTRB(4, 14, 4, 6), child: Text(L.t('Family'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
      for (final f in List.from(d['family'])) Card(child: ListTile(leading: CircleAvatar(child: Text('${f['name']}'.substring(0, 1))), title: Text('${f['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text('${L.t('${f['relation']}')}${f['date_of_birth'] != null ? ' · ${dmy(f['date_of_birth'])}' : ''}${f['aadhaar'] != null ? '\nAadhaar ${f['aadhaar']}' : ''}'), isThreeLine: f['aadhaar'] != null,
        onTap: () => edit(f), trailing: IconButton(icon: const Icon(Icons.delete_outline), onPressed: () async {
          final y = await showDialog<bool>(context: c, builder: (d) => AlertDialog(title: Text('${L.t('Remove')} ${f['name']}?'), actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(d, true), child: Text(L.t('Remove')))]));
          if (y == true) { await Api.I.delete('/me/family/${f['id']}'); if (mounted) setState(() => k++); } }))),
    ]))])));
}

/// Birthday / work-anniversary card, shown once on that day when the app opens.
class Celebration {
  static bool _shown = false;
  static Future<void> check(BuildContext context) async {
    if (_shown) return; _shown = true;
    try {
      final r = Map<String, dynamic>.from(await Api.I.get('/me/celebration'));
      if (r['birthday'] != true && r['anniversary'] != true) { if (context.mounted) await BirthdayCards.check(context); return; }
      if (!context.mounted || await BirthdayCards.seenToday('celebration')) { if (context.mounted) await BirthdayCards.check(context); return; }
      final photo = r['birthday'] == true ? await BirthdayCards.myPhoto() : null;
      if (r['birthday'] == true) BirthdayCards.chime();
      if (!context.mounted) return;
      final en = L.lang.value == 'en'; final bd = r['birthday'] == true; final n = r['name'] ?? '';
      await showDialog(context: context, builder: (c) => Dialog(clipBehavior: Clip.antiAlias, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)), child: Container(
        decoration: const BoxDecoration(gradient: LinearGradient(colors: [Color(0xFFE06A37), Color(0xFF8E2E12)], begin: Alignment.topLeft, end: Alignment.bottomRight)),
        padding: const EdgeInsets.fromLTRB(22, 26, 22, 18), child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(bd ? '🎂🎉🎈' : '🏆🎉', style: const TextStyle(fontSize: 46)), const SizedBox(height: 8),
          if (photo != null) Padding(padding: const EdgeInsets.only(bottom: 10), child: CircleAvatar(radius: 52, backgroundColor: Colors.white, child: CircleAvatar(radius: 48, backgroundImage: NetworkImage(Api.I.fileUrl(photo))))),
          Text(bd ? (en ? 'Happy Birthday, $n!' : 'जन्मदिन मुबारक हो, $n!') : (en ? 'Happy Work Anniversary, $n!' : 'Work anniversary मुबारक, $n!'), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
          const SizedBox(height: 10),
          Text(bd ? (en ? 'Warm wishes from the whole Shree Deshik Infra family. May this year bring you good health, happiness and success 🙏' : 'Shree Deshik Infra परिवार की ओर से हार्दिक शुभकामनाएँ। आपका यह साल सेहत, ख़ुशी और सफलता से भरा हो 🙏')
            : (en ? 'Thank you for ${r['years']} year(s) with Shree Deshik Infra. Your hard work makes our foundation strong 🙏' : 'Shree Deshik Infra के साथ ${r['years']} साल पूरे होने पर धन्यवाद। आपकी मेहनत से ही हमारी नींव मज़बूत है 🙏'),
            textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 14.5, height: 1.4)),
          const SizedBox(height: 18), FilledButton(style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: const Color(0xFF8E2E12)), onPressed: () => Navigator.pop(c), child: Text(en ? 'Thank you 🙏' : 'धन्यवाद 🙏')),
        ]))));
      if (context.mounted) await BirthdayCards.check(context);
    } catch (_) {}
  }
}
