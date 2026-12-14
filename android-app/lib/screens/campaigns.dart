import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/location.dart';
import '../core/theme.dart';
import 'common.dart';

/// #39 — marketing field work: my campaigns → hoardings / placements → field check (photo + GPS + condition).
class CampaignsPage extends StatefulWidget { const CampaignsPage({super.key}); @override State<CampaignsPage> createState() => _CampaignsState(); }
class _CampaignsState extends State<CampaignsPage> {
  bool mine = true; int k = 0;
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Marketing campaigns'))), body: Column(children: [
    Padding(padding: const EdgeInsets.fromLTRB(12, 10, 12, 0), child: Row(children: [
      ChoiceChip(label: Text(L.t('Mine')), selected: mine, onSelected: (_) => setState(() { mine = true; k++; })), const SizedBox(width: 8),
      ChoiceChip(label: Text(L.t('All')), selected: !mine, onSelected: (_) => setState(() { mine = false; k++; })),
    ])),
    Expanded(child: Loader<List>(key: ValueKey('$k$mine'), load: () async => List.from(await Api.I.get('/crm/campaigns${mine ? '?mine=1' : ''}')), builder: (ctx, d, reload) {
      if (d.isEmpty) return Center(child: Text(L.t('No campaigns yet')));
      return ListView(padding: const EdgeInsets.all(12), children: [for (final x in d) Card(child: ListTile(
        leading: const Icon(Icons.campaign_outlined, color: Brand.orange),
        title: Text('${x['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text('${x['source']} · ${x['placements']} ${L.t('placements')} · ${x['leads']} ${L.t('leads')}'),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => Navigator.push(ctx, MaterialPageRoute(builder: (_) => CampaignPage(id: x['id'] as int))),
      ))]);
    })),
  ]));
}

class CampaignPage extends StatefulWidget { final int id; const CampaignPage({super.key, required this.id}); @override State<CampaignPage> createState() => _CampaignState(); }
class _CampaignState extends State<CampaignPage> {
  int k = 0;
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Campaign'))), body: Loader<Map>(key: ValueKey(k), load: () async => Map.from(await Api.I.get('/crm/campaigns/${widget.id}')), builder: (ctx, d, reload) {
    final pls = List.from(d['placements'] ?? []);
    return ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${d['name']}', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
        Text('${d['source']}${d['project'] != null ? ' · ${d['project']}' : ''}', style: const TextStyle(color: Colors.grey)),
        const SizedBox(height: 10),
        Wrap(spacing: 18, runSpacing: 6, children: [
          _num(L.t('Leads'), '${d['leads']}'), _num(L.t('Site visits'), '${d['visits']}'), _num(L.t('Booked'), '${d['booked']}'), _num(L.t('Spent'), '₹${(d['spent'] as num).round()}'),
        ]),
      ]))),
      const SizedBox(height: 6), Section(L.t('Hoardings / placements')),
      if (pls.isEmpty) Padding(padding: const EdgeInsets.all(12), child: Text(L.t('No hoardings or placements yet.'))),
      for (final p in pls) Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          if (p['photo_file_id'] != null) ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(Api.I.fileUrl('${p['photo_file_id']}'), width: 56, height: 56, fit: BoxFit.cover, errorBuilder: (_, __, ___) => const SizedBox(width: 56, height: 56)))
          else Container(width: 56, height: 56, decoration: BoxDecoration(color: Brand.orange.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(8)), child: const Icon(Icons.signpost_outlined, color: Brand.orange)),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${p['title']}', style: const TextStyle(fontWeight: FontWeight.w700)),
            if (p['address'] != null) Text('${p['address']}', style: const TextStyle(fontSize: 12.5, color: Colors.grey)),
            if (p['expires_on'] != null) Text('${L.t('Ends')} ${dmy(p['expires_on'])}${p['days_left'] != null && (p['days_left'] as num) <= 7 ? ' · ${p['days_left']} ${L.t('days left')}' : ''}',
              style: TextStyle(fontSize: 12.5, color: p['days_left'] != null && (p['days_left'] as num) <= 7 ? Brand.err : Colors.grey)),
            if (p['last_check'] != null) Text('${L.t('Last check')}: ${L.t('${p['last_check']['condition']}')} · ${dmy(p['last_check']['at'])}', style: const TextStyle(fontSize: 12.5)),
          ])),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          if (p['lat'] != null) TextButton.icon(onPressed: () => launchUrl(Uri.parse('https://maps.google.com/?q=${p['lat']},${p['lng']}'), mode: LaunchMode.externalApplication), icon: const Icon(Icons.map_outlined), label: Text(L.t('Map'))),
          const Spacer(),
          FilledButton.icon(style: FilledButton.styleFrom(minimumSize: const Size(0, 44)), onPressed: () async { final ok = await Navigator.push(ctx, MaterialPageRoute(builder: (_) => FieldCheckPage(p: Map<String, dynamic>.from(p)))); if (ok == true) setState(() => k++); },
            icon: const Icon(Icons.add_a_photo_outlined), label: Text(L.t('Field check'))),
        ]),
      ]))),
    ]))]);
  }));
  Widget _num(String l, String v) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(v, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: Brand.navy2)), Text(l, style: const TextStyle(fontSize: 11.5, color: Colors.grey))]);
}

class FieldCheckPage extends StatefulWidget { final Map<String, dynamic> p; const FieldCheckPage({super.key, required this.p}); @override State<FieldCheckPage> createState() => _FieldCheckState(); }
class _FieldCheckState extends State<FieldCheckPage> {
  String condition = 'ok'; String? photo; double? lat, lng, acc; bool busy = false, locating = false; final note = TextEditingController();
  @override void initState() { super.initState(); _locate(); }
  Future<void> _locate() async {
    setState(() => locating = true);
    try { final pos = await Tracker.accurate(); if (pos != null && mounted) setState(() { lat = pos.latitude; lng = pos.longitude; acc = pos.accuracy; }); } catch (_) {}
    if (mounted) setState(() => locating = false);
  }
  Future<void> _save() async {
    setState(() => busy = true);
    try {
      final fields = {'condition': condition, if (lat != null) 'lat': '$lat', if (lng != null) 'lng': '$lng', if (note.text.trim().isNotEmpty) 'note': note.text.trim()};
      if (photo != null) { await Api.I.upload('/crm/placements/${widget.p['id']}/checks', File(photo!), fields: fields); }
      else { await Api.I.post('/crm/placements/${widget.p['id']}/checks', {'condition': condition, if (lat != null) 'lat': lat, if (lng != null) 'lng': lng, if (note.text.trim().isNotEmpty) 'note': note.text.trim()}); }
      if (mounted) { toast(context, L.t('Saved ✓')); Navigator.pop(context, true); }
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
    if (mounted) setState(() => busy = false);
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text('${widget.p['title']}')), body: ListView(padding: const EdgeInsets.all(14), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    if (photo != null) ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.file(File(photo!), height: 220, fit: BoxFit.cover)),
    OutlinedButton.icon(onPressed: () async { final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1600); if (x != null) setState(() => photo = x.path); },
      icon: const Icon(Icons.photo_camera_outlined), label: Text(photo == null ? L.t('Take photo') : L.t('Take again'))),
    const SizedBox(height: 10),
    ListTile(leading: Icon(lat != null ? Icons.location_on : Icons.location_searching, color: lat != null ? Brand.ok : Brand.warn),
      title: Text(lat != null ? '${lat!.toStringAsFixed(5)}, ${lng!.toStringAsFixed(5)}' : locating ? L.t('Finding location…') : L.t('Location not found')),
      subtitle: acc != null ? Text('± ${acc!.round()} m') : null, trailing: IconButton(onPressed: locating ? null : _locate, icon: const Icon(Icons.refresh))),
    const SizedBox(height: 6), Text(L.t('Condition'), style: const TextStyle(fontWeight: FontWeight.w700)),
    Wrap(spacing: 8, children: [for (final e in const {'ok': 'OK', 'damaged': 'Damaged', 'missing': 'Missing', 'removed': 'Removed'}.entries)
      ChoiceChip(label: Text(L.t(e.value)), selected: condition == e.key, onSelected: (_) => setState(() => condition = e.key))]),
    const SizedBox(height: 10),
    TextField(controller: note, decoration: InputDecoration(labelText: L.t('Note'), suffixIcon: MicButton(controller: note))),
    const SizedBox(height: 16),
    FilledButton.icon(onPressed: busy ? null : _save, icon: const Icon(Icons.check), label: Text(L.t('Save check'))),
  ]))]));
}
