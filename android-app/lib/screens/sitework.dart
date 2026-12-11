import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';
import 'tasks.dart';
import '../core/lang.dart';

/// Update E for supervisors: material request, labour count, vehicle / fuel, safety & quality check, project progress, site report.
class SiteWorkPage extends StatelessWidget {
  const SiteWorkPage({super.key});
  @override Widget build(BuildContext c) {
    void go(Widget w) => Navigator.push(c, MaterialPageRoute(builder: (_) => w));
    Widget tile(IconData i, String t, String s, Color col, Widget w) => Card(child: ListTile(leading: IconBox(i, col), title: Text(t, style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text(s), trailing: const Icon(Icons.chevron_right), onTap: () => go(w)));
    return Scaffold(appBar: AppBar(title: Text(L.t('Site work'))), body: ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(children: [
      tile(Icons.inventory_2_outlined, L.t('Material माँगें'), L.t('Cement, steel… site के लिए request'), Brand.orange, const MaterialRequestPage()),
      tile(Icons.groups_outlined, L.t('मज़दूर हाज़िरी'), L.t('Contractor के आज कितने मज़दूर'), Brand.ok, const LabourPage()),
      tile(Icons.local_shipping_outlined, L.t('गाड़ी / fuel'), L.t('Km और diesel / petrol'), Brand.blue, const VehicleLogPage()),
      tile(Icons.health_and_safety_outlined, 'Safety check', L.t('रोज़ की safety checklist'), Brand.err, const CheckPage(kind: 'safety')),
      tile(Icons.fact_check_outlined, 'Quality check', L.t('काम की quality checklist'), Brand.navy2, const CheckPage(kind: 'quality')),
      tile(Icons.stacked_bar_chart, 'Project progress', L.t('कौन-सा काम कितने % हुआ'), Brand.warn, const ProgressPage()),
      tile(Icons.add_a_photo_outlined, 'Site daily report', L.t('आज का काम, photo, बारिश'), Brand.orange, const SiteReportPage()),
    ]))]));
  }
}

Future<int?> _pickSite(BuildContext c, List sites, int? cur) async => sites.length == 1 ? sites.first['id'] as int : cur;
Widget _siteBox(List sites, int? v, ValueChanged<int?> on) => DropdownButtonFormField<int>(value: v, decoration: InputDecoration(labelText: L.t('Site *')), items: [for (final s in sites) DropdownMenuItem(value: s['id'] as int, child: Text('${s['name']}'))], onChanged: on);
Future<String?> _photo(BuildContext c) async { final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 60, maxWidth: 1400); if (x == null) return null; final f = await Api.I.upload('/me/files?purpose=task', File(x.path)); return f['id']; }

class MaterialRequestPage extends StatefulWidget { const MaterialRequestPage({super.key}); @override State<MaterialRequestPage> createState() => _MRState(); }
class _MRState extends State<MaterialRequestPage> {
  List sites = [], mats = []; int? site; final List<Map<String, dynamic>> lines = [{'material_id': null, 'qty': ''}]; final note = TextEditingController(); DateTime? need; bool busy = false;
  @override void initState() { super.initState(); Api.I.get('/my-sites').then((v) async { sites = List.from(v); site = await _pickSite(context, sites, site); if (mounted) setState(() {}); }).catchError((_) {}); Api.I.get('/m/materials').then((v) { if (mounted) setState(() => mats = List.from(v)); }).catchError((_) {}); }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Material माँगें'))), body: ListView(padding: const EdgeInsets.all(16), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    _siteBox(sites, site, (v) => setState(() => site = v)), const SizedBox(height: 12),
    for (final (i, l) in lines.indexed) Padding(padding: const EdgeInsets.only(bottom: 8), child: Row(children: [
      Expanded(flex: 3, child: DropdownButtonFormField<int>(value: l['material_id'] as int?, isExpanded: true, decoration: InputDecoration(labelText: L.t('Material')), items: [for (final m in mats) DropdownMenuItem(value: m['id'] as int, child: Text('${m['name']} (${m['unit']})', overflow: TextOverflow.ellipsis))], onChanged: (v) => setState(() => l['material_id'] = v))),
      const SizedBox(width: 8), Expanded(child: TextFormField(initialValue: '${l['qty']}', keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Qty')), onChanged: (v) => l['qty'] = v)),
      if (lines.length > 1) IconButton(onPressed: () => setState(() => lines.removeAt(i)), icon: const Icon(Icons.close))])),
    TextButton.icon(onPressed: () => setState(() => lines.add({'material_id': null, 'qty': ''})), icon: const Icon(Icons.add), label: Text(L.t('और material'))),
    ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.event), title: Text(need == null ? L.t('कब तक चाहिए (optional)') : dmy(ymd(need!))), onTap: () async { final d = await showDatePicker(context: c, firstDate: DateTime.now(), lastDate: DateTime.now().add(const Duration(days: 90))); if (d != null) setState(() => need = d); }),
    TextField(controller: note, decoration: InputDecoration(labelText: L.t('Note'), suffixIcon: MicButton(controller: note))), const SizedBox(height: 16),
    FilledButton.icon(onPressed: busy ? null : () async {
      final items = [for (final l in lines) if (l['material_id'] != null && (num.tryParse('${l['qty']}') ?? 0) > 0) {'material_id': l['material_id'], 'qty': num.parse('${l['qty']}')}];
      if (site == null || items.isEmpty) { toast(c, L.t('Site और material भरें'), error: true); return; }
      setState(() => busy = true);
      try { await Api.I.post('/material-requests', {'site_id': site, 'items': items, if (need != null) 'needed_by': ymd(need!), if (note.text.trim().isNotEmpty) 'note': note.text.trim()}); if (c.mounted) { toast(c, L.t('Request भेज दी ✓')); Navigator.pop(c); } }
      catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); } }, icon: const Icon(Icons.send), label: Text(L.t('Request भेजें'))),
  ]))]));
}

class LabourPage extends StatefulWidget { const LabourPage({super.key}); @override State<LabourPage> createState() => _LabState(); }
class _LabState extends State<LabourPage> {
  List sites = [], cons = []; int? site; int k = 0;
  @override void initState() { super.initState(); Api.I.get('/my-sites').then((v) async { sites = List.from(v); site = await _pickSite(context, sites, site); if (mounted) setState(() {}); }).catchError((_) {}); }
  Future<void> mark(Map c) async {
    final n = TextEditingController();
    final ok = await showDialog<bool>(context: context, builder: (d) => AlertDialog(title: Text('${c['name']} – आज कितने मज़दूर?'), content: TextField(controller: n, autofocus: true, keyboardType: TextInputType.number),
      actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(d, true), child: const Text('Save'))]));
    if (ok != true || site == null) return;
    try { await Api.I.post('/labour-attendance', {'contractor_id': c['id'], 'site_id': site, 'workers': int.tryParse(n.text) ?? 0}); if (mounted) { toast(context, 'Save ✓'); setState(() => k++); } } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('मज़दूर हाज़िरी'))),
    floatingActionButton: FloatingActionButton.extended(onPressed: () async { final name = TextEditingController(), trade = TextEditingController(), rate = TextEditingController();
      final ok = await showDialog<bool>(context: c, builder: (d) => AlertDialog(title: Text(L.t('नया contractor')), content: Column(mainAxisSize: MainAxisSize.min, children: [TextField(controller: name, decoration: InputDecoration(labelText: L.t('नाम'))), TextField(controller: trade, decoration: InputDecoration(labelText: L.t('काम (Mason / Labour…)'))), TextField(controller: rate, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('रोज़ की मज़दूरी ₹ / मज़दूर')))]),
        actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(d, true), child: const Text('Save'))]));
      if (ok == true && name.text.trim().isNotEmpty) { try { await Api.I.post('/contractors', {'name': name.text.trim(), 'trade': trade.text.trim(), 'site_id': site, if (num.tryParse(rate.text) != null) 'daily_rate': num.parse(rate.text)}); setState(() => k++); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } } }, icon: const Icon(Icons.person_add), label: const Text('Contractor')),
    body: ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _siteBox(sites, site, (v) => setState(() => site = v)), const SizedBox(height: 10),
      Loader<List>(key: ValueKey(k), load: () async => List.from(await Api.I.get('/contractors')), builder: (c, d, _) => Column(children: [for (final x in d) if (x['is_active'] == true) Card(child: ListTile(title: Text('${x['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text('${x['trade'] ?? ''}${x['daily_rate'] != null ? ' · ₹${x['daily_rate']}/day' : ''} · इस महीने ${x['man_days_month']} man-days'), trailing: SizedBox(width: 84, height: 40, child: FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(70, 40), maximumSize: const Size(84, 40), padding: EdgeInsets.zero), onPressed: () => mark(x), child: Text(L.t('आज')))))) ])),
    ]))]));
}

class VehicleLogPage extends StatefulWidget { const VehicleLogPage({super.key}); @override State<VehicleLogPage> createState() => _VState(); }
class _VState extends State<VehicleLogPage> {
  List vs = []; int? v; final s = TextEditingController(), e = TextEditingController(), l = TextEditingController(), a = TextEditingController(), p = TextEditingController(); String? bill; bool busy = false;
  @override void initState() { super.initState(); Api.I.get('/vehicles').then((x) { if (mounted) setState(() { vs = List.from(x).where((y) => y['is_active'] == true).toList(); if (vs.length == 1) v = vs.first['id']; }); }).catchError((_) {}); }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('गाड़ी / fuel'))), body: ListView(padding: const EdgeInsets.all(16), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    DropdownButtonFormField<int>(value: v, decoration: InputDecoration(labelText: L.t('गाड़ी *')), items: [for (final x in vs) DropdownMenuItem(value: x['id'] as int, child: Text('${x['number']} ${x['kind'] ?? ''} (last ${x['last_km'] ?? '-'} km)'))], onChanged: (x) => setState(() => v = x)),
    const SizedBox(height: 10), Row(children: [Expanded(child: TextField(controller: s, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('शुरू km')))), const SizedBox(width: 8), Expanded(child: TextField(controller: e, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('आख़िरी km'))))]),
    const SizedBox(height: 10), Row(children: [Expanded(child: TextField(controller: l, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Fuel (litre)')))), const SizedBox(width: 8), Expanded(child: TextField(controller: a, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Fuel ₹'))))]),
    const SizedBox(height: 10), TextField(controller: p, decoration: InputDecoration(labelText: L.t('कहाँ गए / काम'), suffixIcon: MicButton(controller: p))),
    TextButton.icon(onPressed: () async { final id = await _photo(c); if (id != null) setState(() => bill = id); }, icon: Icon(bill == null ? Icons.receipt_long : Icons.check_circle, color: bill == null ? null : Brand.ok), label: Text(L.t('Fuel bill की photo'))),
    const SizedBox(height: 10), FilledButton.icon(onPressed: busy ? null : () async {
      if (v == null) { toast(c, L.t('गाड़ी चुनें'), error: true); return; } setState(() => busy = true);
      try { await Api.I.post('/vehicle-logs', {'vehicle_id': v, if (num.tryParse(s.text) != null) 'start_km': num.parse(s.text), if (num.tryParse(e.text) != null) 'end_km': num.parse(e.text), if (num.tryParse(l.text) != null) 'fuel_litres': num.parse(l.text), if (num.tryParse(a.text) != null) 'fuel_amount': num.parse(a.text), if (p.text.trim().isNotEmpty) 'purpose': p.text.trim(), if (bill != null) 'bill_file_id': bill});
        if (c.mounted) { toast(c, 'Save ✓'); Navigator.pop(c); } } catch (x) { if (c.mounted) toast(c, x.toString(), error: true); } finally { if (mounted) setState(() => busy = false); } }, icon: const Icon(Icons.save), label: const Text('Save')),
  ]))]));
}

class CheckPage extends StatefulWidget { final String kind; const CheckPage({super.key, required this.kind}); @override State<CheckPage> createState() => _CkState(); }
class _CkState extends State<CheckPage> {
  List sites = []; int? site; List<Map<String, dynamic>> items = []; final List<String> photos = []; final note = TextEditingController(); bool busy = false;
  @override void initState() { super.initState();
    Api.I.get('/my-sites').then((v) async { sites = List.from(v); site = await _pickSite(context, sites, site); if (mounted) setState(() {}); }).catchError((_) {});
    Api.I.get('/site-checklists').then((v) { if (mounted) setState(() => items = [for (final t in List.from(v[widget.kind] ?? [])) {'text': t, 'ok': true}]); }).catchError((_) {}); }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(widget.kind == 'safety' ? 'Safety check' : 'Quality check')), body: ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    _siteBox(sites, site, (v) => setState(() => site = v)), const SizedBox(height: 8),
    Text(L.t('जो ठीक नहीं है उसका ✓ हटा दें'), style: TextStyle(fontSize: 12)),
    Card(child: Column(children: [for (final i in items) CheckboxListTile(value: i['ok'] == true, title: Text('${i['text']}'), onChanged: (v) => setState(() => i['ok'] = v == true))])),
    Wrap(spacing: 8, children: [for (final p in photos) ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(Api.I.fileUrl(p), width: 70, height: 70, fit: BoxFit.cover)),
      if (photos.length < 6) IconButton.filledTonal(onPressed: () async { final id = await _photo(c); if (id != null) setState(() => photos.add(id)); }, icon: const Icon(Icons.add_a_photo))]),
    TextField(controller: note, decoration: InputDecoration(labelText: L.t('Note'), suffixIcon: MicButton(controller: note))), const SizedBox(height: 12),
    FilledButton.icon(onPressed: busy ? null : () async {
      if (site == null) { toast(c, L.t('Site चुनें'), error: true); return; } setState(() => busy = true);
      try { final r = await Api.I.post('/site-checks', {'site_id': site, 'kind': widget.kind, 'items': items, 'photo_ids': photos, if (note.text.trim().isNotEmpty) 'note': note.text.trim()}); if (c.mounted) { toast(c, 'Save ✓ – score ${r['score']}%'); Navigator.pop(c); } }
      catch (x) { if (c.mounted) toast(c, x.toString(), error: true); } finally { if (mounted) setState(() => busy = false); } }, icon: const Icon(Icons.save), label: const Text('Save')),
  ]))]));
}

class ProgressPage extends StatefulWidget { const ProgressPage({super.key}); @override State<ProgressPage> createState() => _PgState(); }
class _PgState extends State<ProgressPage> {
  int k = 0;
  Future<void> edit(Map p, Map s) async {
    double v = (s['percent'] as num).toDouble(); final note = TextEditingController(); String? photo;
    final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('${p['name']} – ${s['stage']}', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
      Text('${v.round()}%', textAlign: TextAlign.center, style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w800, color: Brand.orange)),
      Slider(value: v, min: 0, max: 100, divisions: 20, onChanged: (x) => set(() => v = x)),
      TextField(controller: note, decoration: InputDecoration(labelText: L.t('Note'), suffixIcon: MicButton(controller: note))),
      TextButton.icon(onPressed: () async { final id = await _photo(c); if (id != null) set(() => photo = id); }, icon: Icon(photo == null ? Icons.add_a_photo : Icons.check_circle), label: const Text('Photo')),
      FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Save'))]))));
    if (ok != true) return;
    try { await Api.I.post('/project-progress', {'project_id': p['id'], 'stage': s['stage'], 'percent': v.round(), if (note.text.trim().isNotEmpty) 'note': note.text.trim(), if (photo != null) 'photo_file_id': photo}); if (mounted) setState(() => k++); }
    catch (x) { if (mounted) toast(context, x.toString(), error: true); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Project progress'))), body: Loader<List>(key: ValueKey(k), load: () async => List.from(await Api.I.get('/project-progress')), builder: (c, d, _) => ListView(padding: const EdgeInsets.all(12), children: [
    for (final p in d) Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [Expanded(child: Text('${p['name']}', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))), Text('${p['overall']}%', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: Brand.orange))]),
      for (final s in List.from(p['stages'])) InkWell(onTap: () => edit(p, s), child: Padding(padding: const EdgeInsets.symmetric(vertical: 5), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [Expanded(child: Text('${s['stage']}', style: const TextStyle(fontSize: 13))), Text('${s['percent']}%', style: const TextStyle(fontWeight: FontWeight.w700))]),
        LinearProgressIndicator(value: (s['percent'] as num) / 100, minHeight: 7, borderRadius: BorderRadius.circular(6), color: s['percent'] == 100 ? Brand.ok : Brand.orange)]))),
    ])))])));
}
