import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart' show DateFormat;
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';

/// Construction on the phone (site engineers / site managers): project progress, stages, daily progress report with photos, site issues & defects.
class ConstructionPage extends StatelessWidget {
  const ConstructionPage({super.key});
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Construction'))),
    body: Loader<List>(load: () async => List.from(await Api.I.get('/con/overview')), builder: (c, ps, reload) => ps.isEmpty
      ? Center(child: Text(L.t('No project')))
      : RefreshIndicator(onRefresh: () async => reload(), child: ListView.separated(padding: const EdgeInsets.all(12), itemCount: ps.length, separatorBuilder: (_, __) => const SizedBox(height: 10), itemBuilder: (c, i) { final p = Map.from(ps[i]); final pct = ((p['progress_pct'] ?? 0) as num).toDouble();
        return Card(child: InkWell(borderRadius: BorderRadius.circular(16), onTap: () => Navigator.push(c, MaterialPageRoute(builder: (_) => ConProjectPage(project: p))), child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [const IconBox(Icons.apartment, Color(0xFFF97316), size: 40), const SizedBox(width: 10), Expanded(child: Text('${p['name']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))), Text('${pct.round()}%', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 20))]),
          const SizedBox(height: 8), ClipRRect(borderRadius: BorderRadius.circular(6), child: LinearProgressIndicator(value: pct / 100, minHeight: 8)),
          const SizedBox(height: 8), Wrap(spacing: 6, runSpacing: 4, children: [
            if ((p['delayed'] ?? 0) > 0) _chip('${p['delayed']} ${L.t('late')}', Brand.err), if ((p['open_issues'] ?? 0) > 0) _chip('${p['open_issues']} ${L.t('issues')}', Brand.warn),
            _chip('${L.t('Last report')}: ${p['last_dpr'] == null ? '—' : dmy(p['last_dpr'])}', Brand.blue)])])))); }))));
}
Widget _chip(String t, Color c) => Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: c.withValues(alpha: .12), borderRadius: BorderRadius.circular(20)), child: Text(t, style: TextStyle(color: c, fontSize: 11.5, fontWeight: FontWeight.w700)));

class ConProjectPage extends StatefulWidget { final Map project; const ConProjectPage({super.key, required this.project}); @override State<ConProjectPage> createState() => _ConProjectS(); }
class _ConProjectS extends State<ConProjectPage> {
  int k = 0; bool get manage => canDo(['construction.manage']);
  @override Widget build(BuildContext c) => DefaultTabController(length: 3, child: Scaffold(
    appBar: AppBar(title: Text('${widget.project['name']}'), bottom: TabBar(tabs: [Tab(text: L.t('Stages')), Tab(text: L.t('Daily report')), Tab(text: L.t('Issues'))])),
    floatingActionButton: manage ? Builder(builder: (b) => FloatingActionButton.extended(heroTag: 'con_add', onPressed: () async { final t = DefaultTabController.of(b).index; final ok = t == 2 ? await _issue(c) : await _dpr(c); if (ok == true) setState(() => k++); }, icon: const Icon(Icons.add), label: Text(L.t('Add')))) : null,
    body: Loader<Map>(key: ValueKey(k), load: () async => Map.from(await Api.I.get('/con/projects/${widget.project['id']}')), builder: (c, d, reload) => TabBarView(children: [
      ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), children: [for (final s in (d['stages'] as List)) Card(child: ListTile(
        title: Text('${s['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const SizedBox(height: 4), ClipRRect(borderRadius: BorderRadius.circular(5), child: LinearProgressIndicator(value: ((s['progress_pct'] ?? 0) as num) / 100, minHeight: 6, color: s['delayed'] == true ? Brand.err : null)),
          if (s['planned_end'] != null) Padding(padding: const EdgeInsets.only(top: 3), child: Text('${L.t('Planned end')}: ${dmy(s['planned_end'])}${s['delayed'] == true ? ' · ${L.t('late')}' : ''}', style: TextStyle(fontSize: 11.5, color: s['delayed'] == true ? Brand.err : null)))]),
        trailing: Text('${s['progress_pct']}%', style: const TextStyle(fontWeight: FontWeight.w900)),
        onTap: !manage ? null : () async { final v = await _pct(c, s); if (v != null) { try { await Api.I.patch('/con/stages/${s['id']}', {'progress_pct': v}); reload(); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } } })),
        if ((d['stages'] as List).isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('Stages are set on the website (Construction).'), textAlign: TextAlign.center))]),
      ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), children: [for (final r in (d['dpr'] as List)) Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [Text(dmy(r['report_date']), style: const TextStyle(fontWeight: FontWeight.w800)), const SizedBox(width: 8), if (r['stage'] != null) _chip('${r['stage']}${r['progress_pct'] != null ? ' → ${r['progress_pct']}%' : ''}', Brand.blue), const Spacer(), Text('👷 ${r['labour_count']}')]),
        const SizedBox(height: 4), Text('${r['work_done']}'), if (r['issues'] != null) Text('⚠️ ${r['issues']}', style: const TextStyle(color: Brand.err)),
        if ((r['photo_ids'] as List? ?? []).isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: SizedBox(height: 64, child: ListView(scrollDirection: Axis.horizontal, children: [for (final p in r['photo_ids']) Padding(padding: const EdgeInsets.only(right: 6), child: ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(Api.I.fileUrl('$p'), width: 64, height: 64, fit: BoxFit.cover, errorBuilder: (_, __, ___) => const SizedBox(width: 64))))]))),
        Text('${r['by_name'] ?? ''}', style: const TextStyle(fontSize: 11.5, color: Colors.grey))])))]),
      ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), children: [for (final i in (d['issues'] as List)) Card(child: ListTile(
        leading: IconBox(i['kind'] == 'defect' ? Icons.build_circle_outlined : Icons.report_problem_outlined, ['high', 'critical'].contains(i['severity']) ? Brand.err : Brand.warn, size: 38),
        title: Text('${i['title']}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('${i['stage'] ?? ''}${i['due_date'] != null ? ' · ${L.t('by')} ${dmy(i['due_date'])}' : ''} · ${i['status']}'),
        onTap: () async { final r = await askReason(c, title: L.t('What was done?'), hint: L.t('Resolution'), icon: Icons.check_circle_outline); if (r == null || r.isEmpty) return;
          try { await Api.I.patch('/con/issues/${i['id']}', {'status': 'resolved', 'resolution': r}); reload(); if (c.mounted) toast(c, L.t('Marked resolved ✓')); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } })),
        if ((d['issues'] as List).isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('No open issue ✓'), textAlign: TextAlign.center))]),
    ]))));

  Future<int?> _pct(BuildContext c, Map s) async { double v = ((s['progress_pct'] ?? 0) as num).toDouble();
    return showDialog<int>(context: c, builder: (d) => StatefulBuilder(builder: (d, set) => AlertDialog(title: Text('${s['name']}'), content: Column(mainAxisSize: MainAxisSize.min, children: [Text('${v.round()}%', style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w900)), Slider(value: v, max: 100, divisions: 20, onChanged: (x) => set(() => v = x))]),
      actions: [TextButton(onPressed: () => Navigator.pop(d), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(d, v.round()), child: Text(L.t('Save')))]))); }

  Future<bool?> _dpr(BuildContext c) => showModalBottomSheet<bool>(context: c, isScrollControlled: true, builder: (s) => _DprForm(project: widget.project));
  Future<bool?> _issue(BuildContext c) async {
    final t = await askReason(c, title: L.t('Site issue / defect'), hint: L.t('What is the problem?'), icon: Icons.report_problem_outlined, chips: [L.t('Material short'), L.t('Crack'), L.t('Leakage'), L.t('Labour short'), L.t('Drawing not clear')]);
    if (t == null || t.isEmpty || !c.mounted) return false;
    try { await Api.I.post('/con/issues', {'project_id': widget.project['id'], 'kind': RegExp('crack|leak', caseSensitive: false).hasMatch(t) ? 'defect' : 'issue', 'title': t.length > 150 ? t.substring(0, 150) : t, 'detail': t, 'severity': 'medium'}); if (c.mounted) toast(c, L.t('Issue added')); return true; }
    catch (e) { if (c.mounted) toast(c, e.toString(), error: true); return false; }
  }
}

class _DprForm extends StatefulWidget { final Map project; const _DprForm({required this.project}); @override State<_DprForm> createState() => _DprFormS(); }
class _DprFormS extends State<_DprForm> {
  final work = TextEditingController(), labour = TextEditingController(), issues = TextEditingController(); int? stage; double? pct; final photos = <String>[]; bool busy = false; List stages = [];
  @override void initState() { super.initState(); Api.I.get('/con/projects/${widget.project['id']}/stages').then((s) { if (mounted) setState(() => stages = List.from(s)); }).catchError((_) {}); }
  Future<void> addPhoto(ImageSource src) async { final x = await ImagePicker().pickImage(source: src, imageQuality: 70, maxWidth: 1600); if (x == null) return; setState(() => busy = true);
    try { final r = await Api.I.upload('/con/files', File(x.path)); setState(() => photos.add('${r['id']}')); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); } }
  Future<void> save() async { if (work.text.trim().isEmpty) { toast(context, L.t('Write the work done today'), error: true); return; } setState(() => busy = true);
    try { await Api.I.post('/con/dpr', {'project_id': widget.project['id'], if (stage != null) 'stage_id': stage, 'work_done': work.text.trim(), 'labour_count': int.tryParse(labour.text) ?? 0, if (stage != null && pct != null) 'progress_pct': pct!.round(), if (issues.text.trim().isNotEmpty) 'issues': issues.text.trim(), 'photo_ids': photos});
      if (mounted) { toast(context, L.t('Daily report saved ✓')); Navigator.pop(context, true); } } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); } }
  @override Widget build(BuildContext c) => Padding(padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(c).viewInsets.bottom + 16), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Text('${L.t('Daily report')} · ${DateFormat('d MMM').format(DateTime.now())}', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
    DropdownButtonFormField<int>(value: stage, decoration: InputDecoration(labelText: L.t('Stage')), items: [for (final s in stages) DropdownMenuItem(value: s['id'] as int, child: Text('${s['name']} (${s['progress_pct']}%)'))], onChanged: (v) => setState(() { stage = v; pct = ((stages.firstWhere((s) => s['id'] == v)['progress_pct'] ?? 0) as num).toDouble(); })),
    if (stage != null) Row(children: [Text('${L.t('Done')}: ${pct?.round() ?? 0}%'), Expanded(child: Slider(value: pct ?? 0, max: 100, divisions: 20, onChanged: (v) => setState(() => pct = v)))]),
    TextField(controller: work, maxLines: 3, decoration: InputDecoration(labelText: L.t('Work done today'))), const SizedBox(height: 8),
    TextField(controller: labour, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Labour on site'))), const SizedBox(height: 8),
    TextField(controller: issues, decoration: InputDecoration(labelText: L.t('Problem (optional)'))), const SizedBox(height: 10),
    Wrap(spacing: 8, runSpacing: 8, children: [OutlinedButton.icon(onPressed: busy ? null : () => addPhoto(ImageSource.camera), icon: const Icon(Icons.photo_camera), label: Text(L.t('Photo'))), OutlinedButton.icon(onPressed: busy ? null : () => addPhoto(ImageSource.gallery), icon: const Icon(Icons.photo_library), label: Text(L.t('Gallery'))), if (photos.isNotEmpty) Chip(label: Text('${photos.length} ${L.t('photos')}'))]),
    const SizedBox(height: 12), FilledButton(onPressed: busy ? null : save, child: Text(busy ? L.t('Please wait…') : L.t('Save report')))])));
}
