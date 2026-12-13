import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:open_filex/open_filex.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';

/// #41 — Bookings & buyers for staff (dashboard, ledger, customer edit, possession) and the buyer's possession screen.
String _cr(dynamic v) { final x = num.tryParse('${v ?? 0}') ?? 0; if (x >= 10000000) return '₹${(x / 10000000).toStringAsFixed(2)} Cr'; if (x >= 100000) return '₹${(x / 100000).toStringAsFixed(1)} L'; return inr(x); }
const _hs = {'not_started': 'Not started', 'in_progress': 'In progress', 'ready': 'Ready', 'handed_over': 'Handed over'};
const _cat = {'legal': 'Property / legal', 'accounts': 'Payment / accounts', 'handover': 'Handover'};

class BookingsDashPage extends StatefulWidget { const BookingsDashPage({super.key}); @override State<BookingsDashPage> createState() => _BDash(); }
class _BDash extends State<BookingsDashPage> {
  String? pid; bool dueOnly = false; int k = 0; final q = TextEditingController();
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Bookings & buyers')), actions: [
    IconButton(tooltip: L.t('Update many customers (website)'), icon: const Icon(Icons.group_outlined), onPressed: () => launchUrl(Uri.parse('${Api.I.server}/crm/bookings/'), mode: LaunchMode.externalApplication))]),
    body: Loader<Map>(key: ValueKey('$pid$k'), load: () async => Map.from(await Api.I.get('/crm/bookings-dashboard${pid != null ? '?project_id=$pid' : ''}')), builder: (ctx, d, reload) {
      final t = Map.from(d['totals']); final rows = List.from(d['rows']).where((r) => (!dueOnly || (r['due_now'] as num) > 0) && (q.text.isEmpty || '${r['buyer_name']} ${r['phone']} ${r['unit']}'.toLowerCase().contains(q.text.toLowerCase()))).toList();
      return ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        DropdownButtonFormField<String?>(value: pid, decoration: InputDecoration(labelText: L.t('Project')), items: [DropdownMenuItem(value: null, child: Text(L.t('All projects'))), for (final p in d['projects']) DropdownMenuItem(value: '${p['id']}', child: Text('${p['name']}'))], onChanged: (v) => setState(() => pid = v)),
        const SizedBox(height: 10),
        GridView.count(crossAxisCount: 2, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), childAspectRatio: 2.2, mainAxisSpacing: 8, crossAxisSpacing: 8, children: [
          _tile(L.t('Active bookings'), '${t['active']}', Icons.verified_outlined, Brand.blue), _tile(L.t('Total sale value'), _cr(t['sale_value']), Icons.currency_rupee, Brand.orange),
          _tile(L.t('Received'), _cr(t['received']), Icons.account_balance_wallet_outlined, Brand.ok), _tile(L.t('Outstanding'), _cr(t['outstanding']), Icons.hourglass_bottom, Brand.warn),
        ]),
        if ((t['due_now'] as num) > 0) Card(color: Brand.err.withValues(alpha: .07), child: ListTile(leading: const Icon(Icons.warning_amber, color: Brand.err), title: Text('${L.t('Due now')}: ${_cr(t['due_now'])}', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text('${t['overdue_count']} ${L.t('late')}'),
          trailing: Switch(value: dueOnly, onChanged: (v) => setState(() => dueOnly = v)))),
        TextField(controller: q, decoration: InputDecoration(prefixIcon: const Icon(Icons.search), hintText: L.t('Search buyer, mobile, unit')), onChanged: (_) => setState(() {})),
        const SizedBox(height: 8),
        if (rows.isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('No bookings.'), textAlign: TextAlign.center)),
        for (final r in rows) Card(child: ListTile(
          title: Text('${r['buyer_name']}', style: const TextStyle(fontWeight: FontWeight.w800)),
          subtitle: Text('${r['project']} · ${r['unit']}\n${L.t('Received')} ${_cr(r['received'])} / ${_cr(r['net'])} · ${L.t('Handover')}: ${L.t(_hs[r['handover']] ?? '')}'), isThreeLine: true,
          trailing: (r['overdue'] as num) > 0 ? _pill('${_cr(r['overdue'])} ${L.t('late')}', Brand.err) : (r['due_now'] as num) > 0 ? _pill('${_cr(r['due_now'])} ${L.t('due')}', Brand.warn) : _pill(_cr(r['outstanding']), (r['outstanding'] as num) > 0 ? Brand.blue : Brand.ok),
          onTap: () async { await Navigator.push(ctx, MaterialPageRoute(builder: (_) => BookingDetailPage(id: r['id'] as int, title: '${r['buyer_name']}'))); setState(() => k++); },
        )),
      ]))]);
    }));
  Widget _tile(String l, String v, IconData i, Color c) => Card(margin: EdgeInsets.zero, child: Padding(padding: const EdgeInsets.all(10), child: Row(children: [Icon(i, color: c), const SizedBox(width: 8),
    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [FittedBox(child: Text(v, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900))), Text(l, style: const TextStyle(fontSize: 11, color: Colors.grey), maxLines: 1, overflow: TextOverflow.ellipsis)]))])));
}
Widget _pill(String t, Color c) => Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4), decoration: BoxDecoration(color: c.withValues(alpha: .13), borderRadius: BorderRadius.circular(8)), child: Text(t, style: TextStyle(color: c, fontWeight: FontWeight.w800, fontSize: 12)));

class BookingDetailPage extends StatefulWidget { final int id; final String title; const BookingDetailPage({super.key, required this.id, required this.title}); @override State<BookingDetailPage> createState() => _BDetail(); }
class _BDetail extends State<BookingDetailPage> {
  @override Widget build(BuildContext c) => DefaultTabController(length: 3, child: Scaffold(appBar: AppBar(title: Text(widget.title), actions: [IconButton(tooltip: L.t('Send payment statement'), icon: const Icon(Icons.receipt_long_outlined), onPressed: () => statementShare(c, widget.id)), IconButton(tooltip: L.t('Booking form'), icon: const Icon(Icons.description_outlined), onPressed: () => bookingFormSheet(c, widget.id))], bottom: TabBar(tabs: [Tab(text: L.t('Payments')), Tab(text: L.t('Customer')), Tab(text: L.t('Possession'))])),
    body: TabBarView(children: [_Ledger(id: widget.id), _Customer(id: widget.id), PossessionStaff(id: widget.id)])));
}

class _Ledger extends StatelessWidget { final int id; const _Ledger({required this.id});
  @override Widget build(BuildContext c) => Loader<Map>(load: () async => Map.from(await Api.I.get('/crm/bookings/$id/ledger')), builder: (ctx, d, reload) => ListView(padding: const EdgeInsets.all(12), children: [
    Card(child: Padding(padding: const EdgeInsets.all(14), child: Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [
      for (final x in [[L.t('Agreement value'), d['net']], [L.t('Received'), d['received']], [L.t('Outstanding'), d['outstanding']], [L.t('Due now'), d['due_now']]])
        Column(children: [Text(_cr(x[1]), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)), Text('${x[0]}', style: const TextStyle(fontSize: 11, color: Colors.grey))])]))),
    Section(L.t('Payment schedule')),
    for (final s in d['schedule']) Card(child: ListTile(dense: true, title: Text('${s['stage']}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('${inr(s['amount'])} · ${s['due_date'] != null ? dmy(s['due_date']) : '—'}'),
      trailing: _pill(s['state'] == 'paid' ? L.t('Paid') : s['state'] == 'overdue' ? L.t('Late') : (s['balance'] as num) > 0 && s['state'] != 'upcoming' ? '${L.t('Due')} ${inr(s['balance'])}' : L.t('Upcoming'), s['state'] == 'paid' ? Brand.ok : s['state'] == 'overdue' ? Brand.err : s['state'] == 'upcoming' ? Colors.grey : Brand.warn))),
    Section(L.t('Receipts')),
    if ((d['receipts'] as List).isEmpty) Padding(padding: const EdgeInsets.all(16), child: Text(L.t('No payment yet'))),
    for (final r in d['receipts']) Card(child: ListTile(dense: true, leading: const Icon(Icons.receipt_long, color: Brand.ok), title: Text(inr(r['amount']), style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text('${r['receipt_no'] ?? ''} · ${dmy(r['paid_on'])} · ${r['mode']}'))),
  ]));
}

class _Customer extends StatefulWidget { final int id; const _Customer({required this.id}); @override State<_Customer> createState() => _CustS(); }
class _CustS extends State<_Customer> {
  final ctl = <String, TextEditingController>{}; Map? d; bool busy = false; String? err;
  static const f = [['buyer_name', 'Name'], ['phone', 'Mobile'], ['buyer_email', 'Email'], ['buyer_address', 'Address'], ['buyer_dob', 'Date of birth'], ['buyer_anniversary', 'Anniversary'], ['remarks', 'Remarks']];
  @override void initState() { super.initState(); _load(); }
  Future<void> _load() async { try { final x = Map.from(await Api.I.get('/crm/customers/${widget.id}')); for (final e in f) { ctl[e[0]] = TextEditingController(text: '${x[e[0]] ?? ''}'); } if (mounted) setState(() => d = x); } catch (e) { if (mounted) setState(() => err = '$e'); } }
  Future<void> _save() async {
    setState(() { busy = true; err = null; }); final can = List.from(d!['can_edit']); final body = <String, dynamic>{};
    for (final e in f) { if (can.contains(e[0]) && ctl[e[0]]!.text.trim() != '${d![e[0]] ?? ''}') body[e[0]] = ctl[e[0]]!.text.trim(); }
    try { if (body.isEmpty) { toast(context, L.t('Nothing changed')); } else { final r = Map.from(await Api.I.patch('/crm/customers/${widget.id}', body)); if (mounted) toast(context, (r['warnings'] as List).isNotEmpty ? '${L.t('Saved ✓')} – ${r['warnings'][0]}' : L.t('Saved ✓')); await _load(); } }
    catch (e) { if (mounted) setState(() => err = '$e'); }
    if (mounted) setState(() => busy = false);
  }
  @override Widget build(BuildContext c) {
    if (d == null) return Center(child: err != null ? Text(err!) : const CircularProgressIndicator());
    final can = List.from(d!['can_edit']);
    return ListView(padding: const EdgeInsets.all(14), children: [
      if (err != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(err!, style: const TextStyle(color: Brand.err))),
      for (final e in f) Padding(padding: const EdgeInsets.only(bottom: 10), child: TextField(controller: ctl[e[0]], enabled: can.contains(e[0]),
        keyboardType: e[0] == 'phone' ? TextInputType.phone : e[0] == 'buyer_email' ? TextInputType.emailAddress : TextInputType.text,
        decoration: InputDecoration(labelText: L.t(e[1]), helperText: e[0].contains('dob') || e[0].contains('anniversary') ? 'YYYY-MM-DD' : !can.contains(e[0]) ? L.t('Only a sales manager can change this') : null))),
      if (can.isNotEmpty) FilledButton.icon(onPressed: busy ? null : _save, icon: const Icon(Icons.save), label: Text(L.t('Save customer'))),
      const SizedBox(height: 8), Text(L.t('Price, payments and instalments are not changed here.'), style: const TextStyle(fontSize: 12, color: Colors.grey)),
      if ((d!['history'] as List).isNotEmpty) ...[Section(L.t('Changes')), for (final h in (d!['history'] as List).take(20)) ListTile(dense: true, title: Text('${h['field']}: ${h['old_value'] ?? '—'} → ${h['new_value'] ?? '—'}'), subtitle: Text('${h['by_email'] ?? ''} · ${dmy(h['at'])}'))],
    ]);
  }
}

/// Possession checklist, handover status, snags – for site / possession staff.
class PossessionStaff extends StatefulWidget { final int id; const PossessionStaff({super.key, required this.id}); @override State<PossessionStaff> createState() => _PosS(); }
class _PosS extends State<PossessionStaff> {
  int k = 0;
  Future<void> _do(Future<dynamic> Function() f, String ok) async { try { await f(); if (mounted) { toast(context, L.t(ok)); setState(() => k++); } } catch (e) { if (mounted) toast(context, '$e', error: true); } }
  @override Widget build(BuildContext c) => Loader<Map>(key: ValueKey(k), load: () async => Map.from(await Api.I.get('/crm/bookings/${widget.id}/possession')), builder: (ctx, d, reload) {
    final h = Map.from(d['handover']); final s = Map.from(d['summary']); final items = List.from(d['items']);
    return ListView(padding: const EdgeInsets.all(12), children: [
      Card(child: ListTile(title: Text('${L.t('Handover')}: ${L.t(_hs[h['status']] ?? '')}', style: const TextStyle(fontWeight: FontWeight.w800)),
        subtitle: Text('${L.t('Required')} ${s['required_done']}/${s['required']} · ${L.t('Open snags')} ${s['open_snags']}${h['customer_ack_at'] != null ? '\n${L.t('Buyer confirmed')} ${dmy(h['customer_ack_at'])}' : ''}'),
        trailing: PopupMenuButton<String>(onSelected: (v) => _do(() => Api.I.put('/crm/bookings/${widget.id}/handover', {'status': v}), 'Saved ✓'), itemBuilder: (_) => [for (final e in _hs.entries) PopupMenuItem(value: e.key, child: Text(L.t(e.value)))]))),
      if (items.isEmpty) Padding(padding: const EdgeInsets.all(16), child: Text(L.t('No checklist for this project yet. A sales manager sets it on the website.'))),
      for (final cat in _cat.keys) if (items.any((i) => i['category'] == cat)) ...[Section(L.t(_cat[cat]!)),
        for (final it in items.where((i) => i['category'] == cat)) Card(child: ListTile(dense: true,
          leading: Icon(it['status'] == 'done' ? Icons.check_circle : it['status'] == 'na' ? Icons.remove_circle_outline : Icons.radio_button_unchecked, color: it['status'] == 'done' ? Brand.ok : Colors.grey),
          title: Text('${it['title']}'), subtitle: it['requirement'] == 'required' ? Text(L.t('required'), style: const TextStyle(color: Brand.warn)) : null,
          trailing: PopupMenuButton<String>(onSelected: (v) => _do(() => Api.I.put('/crm/bookings/${widget.id}/possession/${it['id']}', {'status': v}), 'Saved ✓'), itemBuilder: (_) => [
            PopupMenuItem(value: 'pending', child: Text(L.t('Pending'))), PopupMenuItem(value: 'done', child: Text(L.t('Done'))), if (it['requirement'] != 'required') PopupMenuItem(value: 'na', child: Text(L.t('Not applicable')))])))],
      Section(L.t('Snags / defects')),
      for (final g in d['snags']) Card(child: ListTile(dense: true, leading: Icon(g['status'] == 'open' ? Icons.build_circle_outlined : Icons.check_circle, color: g['status'] == 'open' ? Brand.err : Brand.ok),
        title: Text('${g['title']}'), subtitle: Text('${g['location'] ?? ''}${g['raised_by_customer'] == true ? ' · ${L.t('buyer')}' : ''}'),
        trailing: PopupMenuButton<String>(onSelected: (v) => _do(() => Api.I.patch('/crm/snags/${g['id']}', {'status': v}), 'Saved ✓'), itemBuilder: (_) => [PopupMenuItem(value: 'open', child: Text(L.t('Open'))), PopupMenuItem(value: 'fixed', child: Text(L.t('Fixed'))), PopupMenuItem(value: 'closed', child: Text(L.t('Closed')))]))),
      OutlinedButton.icon(onPressed: () => _addSnag(ctx), icon: const Icon(Icons.add_a_photo_outlined), label: Text(L.t('Add snag'))),
    ]);
  });
  Future<void> _addSnag(BuildContext c) async {
    final t = TextEditingController(), w = TextEditingController(); String? photo;
    final ok = await showDialog<bool>(context: c, builder: (dc) => StatefulBuilder(builder: (dc, ss) => AlertDialog(title: Text(L.t('Add snag')), content: Column(mainAxisSize: MainAxisSize.min, children: [
      TextField(controller: t, decoration: InputDecoration(labelText: L.t('What is wrong?'))), TextField(controller: w, decoration: InputDecoration(labelText: L.t('Where'))), const SizedBox(height: 8),
      OutlinedButton.icon(onPressed: () async { final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1600); if (x != null) ss(() => photo = x.path); }, icon: Icon(photo == null ? Icons.photo_camera_outlined : Icons.check), label: Text(L.t(photo == null ? 'Take photo' : 'Photo added'))),
    ]), actions: [TextButton(onPressed: () => Navigator.pop(dc, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(dc, t.text.trim().isNotEmpty), child: Text(L.t('Save')))])));
    if (ok != true) return;
    await _do(() => photo != null ? Api.I.upload('/crm/bookings/${widget.id}/snags', File(photo!), fields: {'title': t.text.trim(), if (w.text.trim().isNotEmpty) 'location': w.text.trim()}) : Api.I.post('/crm/bookings/${widget.id}/snags', {'title': t.text.trim(), if (w.text.trim().isNotEmpty) 'location': w.text.trim()}), 'Snag added');
  }
}

/// Buyer: own possession checklist, handover confirmation, report a problem.
class BuyerPossessionPage extends StatefulWidget { final int bookingId; const BuyerPossessionPage({super.key, required this.bookingId}); @override State<BuyerPossessionPage> createState() => _BuyPos(); }
class _BuyPos extends State<BuyerPossessionPage> {
  int k = 0;
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Possession'))), body: Loader<Map>(key: ValueKey(k), load: () async => Map.from(await Api.I.get('/customer/bookings/${widget.bookingId}/possession')), builder: (ctx, d, reload) {
    final h = Map.from(d['handover']); final items = List.from(d['items']);
    return ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${L.t('Handover')}: ${L.t(_hs[h['status']] ?? '')}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
        if (h['planned_on'] != null) Text('${L.t('Planned on')} ${dmy(h['planned_on'])}'),
        for (final x in h['keys'] ?? []) Text('🔑 ${x['label']} × ${x['count']}'),
        for (final x in h['meters'] ?? []) Text('⚡ ${x['kind']} ${x['number'] ?? ''}: ${x['reading'] ?? ''}'),
        if (['ready', 'handed_over'].contains(h['status'])) Padding(padding: const EdgeInsets.only(top: 10), child: h['customer_ack_at'] != null ? Text('✅ ${L.t('You confirmed the handover')} ${dmy(h['customer_ack_at'])}', style: const TextStyle(color: Brand.ok, fontWeight: FontWeight.w700))
          : FilledButton.icon(onPressed: () async { try { await Api.I.post('/customer/bookings/${widget.bookingId}/handover-ack'); if (mounted) setState(() => k++); } catch (e) { if (ctx.mounted) toast(ctx, '$e', error: true); } }, icon: const Icon(Icons.key), label: Text(L.t('I received the keys')))),
      ]))),
      if (items.isEmpty) Padding(padding: const EdgeInsets.all(16), child: Text(L.t('The checklist will appear here near possession.'), textAlign: TextAlign.center)),
      for (final cat in _cat.keys) if (items.any((i) => i['category'] == cat)) ...[Section(L.t(_cat[cat]!)),
        for (final it in items.where((i) => i['category'] == cat)) Card(child: ListTile(dense: true, leading: Text(it['status'] == 'done' ? '✅' : it['status'] == 'na' ? '➖' : '⏳', style: const TextStyle(fontSize: 18)), title: Text('${it['title']}'),
          trailing: it['file_id'] != null ? const Icon(Icons.open_in_new) : null, onTap: it['file_id'] != null ? () => launchUrl(Uri.parse(Api.I.fileUrl('${it['file_id']}')), mode: LaunchMode.externalApplication) : null))],
      Section(L.t('Problems in the unit')),
      for (final g in d['snags']) Card(child: ListTile(dense: true, title: Text('${g['title']}'), subtitle: g['location'] != null ? Text('${g['location']}') : null, trailing: _pill(g['status'] == 'open' ? L.t('Open') : L.t('Fixed'), g['status'] == 'open' ? Brand.warn : Brand.ok))),
      OutlinedButton.icon(onPressed: () async {
        final t = TextEditingController(), w = TextEditingController();
        final ok = await showDialog<bool>(context: ctx, builder: (dc) => AlertDialog(title: Text(L.t('Report a problem')), content: Column(mainAxisSize: MainAxisSize.min, children: [TextField(controller: t, decoration: InputDecoration(labelText: L.t('What is wrong?'))), TextField(controller: w, decoration: InputDecoration(labelText: L.t('Where (room)')))]),
          actions: [TextButton(onPressed: () => Navigator.pop(dc, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(dc, t.text.trim().isNotEmpty), child: Text(L.t('Send')))]));
        if (ok != true) return;
        try { await Api.I.post('/customer/bookings/${widget.bookingId}/snags', {'title': t.text.trim(), if (w.text.trim().isNotEmpty) 'location': w.text.trim()}); if (mounted) setState(() => k++); } catch (e) { if (ctx.mounted) toast(ctx, '$e', error: true); }
      }, icon: const Icon(Icons.build_outlined), label: Text(L.t('Report a problem'))),
    ]))]);
  }));
}


/// Booking form PDF (Original = company's own form, Premium = new design). Opening or saving never changes the booking or any payment.
/// Payment status (sale value, received, balance, due now, next) with a statement PDF link, sent to the customer on WhatsApp.
Future<void> statementShare(BuildContext c, int id) async {
  try {
    final r = Map.from(await Api.I.post('/crm/bookings/$id/statement-share', {}));
    final phone = '${r['phone'] ?? ''}'.replaceAll(RegExp(r'\D'), '');
    final p10 = phone.length > 10 ? phone.substring(phone.length - 10) : phone;
    final msg = '${r['text']}\n${Api.I.server}${r['path']}';
    await launchUrl(Uri.parse('https://wa.me/91$p10?text=${Uri.encodeComponent(msg)}'), mode: LaunchMode.externalApplication);
  } catch (e) { if (c.mounted) toast(c, '$e'); }
}

Future<void> bookingFormSheet(BuildContext c, int id) async {
  Map info = {}; try { info = Map.from(await Api.I.get('/crm/bookings/$id/booking-forms')); } catch (e) { if (c.mounted) toast(c, '$e'); return; }
  String t = '${info['template'] ?? 'original'}'; bool busy = false;
  if (!c.mounted) return;
  await showModalBottomSheet(context: c, isScrollControlled: true, builder: (s) => StatefulBuilder(builder: (s, set) => Padding(padding: const EdgeInsets.fromLTRB(18, 16, 18, 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Text(L.t('Booking form'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17)),
    const SizedBox(height: 8),
    for (final k in ['original', 'premium']) RadioListTile<String>(value: k, groupValue: t, onChanged: (v) => set(() => t = v!), title: Text(k == 'original' ? L.t('Original (company form)') : L.t('Premium (new design)'))),
    const SizedBox(height: 6),
    FilledButton.icon(icon: const Icon(Icons.picture_as_pdf), label: Text(busy ? L.t('Making…') : L.t('Open PDF')), onPressed: busy ? null : () async {
      set(() => busy = true);
      try { final p = await Api.I.download('/crm/bookings/$id/booking-form.pdf?template=$t', 'Booking-form-$t-$id.pdf'); await OpenFilex.open(p); } catch (e) { if (s.mounted) toast(s, '$e'); }
      if (s.mounted) set(() => busy = false);
    }),
    const SizedBox(height: 6),
    OutlinedButton.icon(icon: const Icon(Icons.save_outlined), label: Text(L.t('Save to booking')), onPressed: busy ? null : () async {
      set(() => busy = true);
      try { final r = Map.from(await Api.I.post('/crm/bookings/$id/booking-form', {'template': t})); if (s.mounted) toast(s, '${L.t('Saved')} (v${r['version']})'); } catch (e) { if (s.mounted) toast(s, '$e'); }
      if (s.mounted) set(() => busy = false);
    }),
    const SizedBox(height: 8),
    Text(L.t('Opening or saving the form never confirms the booking or changes any payment.'), style: const TextStyle(color: Colors.grey, fontSize: 12)),
  ]))));
}
