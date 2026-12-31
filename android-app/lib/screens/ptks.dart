import 'dart:io';
import 'dart:math';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:open_filex/open_filex.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';

/// PTKS – petty cash book. The Google Sheet is the book; this screen adds, changes and removes its lines, shows it and prints it.
class PtksPage extends StatefulWidget { const PtksPage({super.key}); @override State<PtksPage> createState() => _PtksState(); }
class _PtksState extends State<PtksPage> {
  Map? d; String? error; bool loading = true;
  @override void initState() { super.initState(); load(); }
  Future<void> load({bool fresh = false}) async {
    setState(() => loading = true);
    try { final r = await Api.I.get('/ptks${fresh ? '?fresh=1' : ''}'); if (mounted) setState(() { d = r as Map; error = null; }); }
    catch (e) { if (mounted) { if (d == null) { setState(() => error = '$e'); } else { toast(context, '$e', error: true); } } }
    finally { if (mounted) setState(() => loading = false); }
  }
  Future<void> connect() async { if (await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => const PtksConnectPage())) == true) load(fresh: true); }

  @override Widget build(BuildContext c) => DefaultTabController(length: 3, child: Scaffold(
    appBar: AppBar(title: const Text('PTKS'), actions: [
      IconButton(tooltip: 'Refresh', icon: const Icon(Icons.refresh), onPressed: loading ? null : () => load(fresh: true)),
      if (isAdminRole) IconButton(tooltip: 'Google Sheet link', icon: const Icon(Icons.link), onPressed: connect)],
      bottom: const TabBar(tabs: [Tab(text: 'NEW ENTRY'), Tab(text: 'VIEW'), Tab(text: 'PRINT')])),
    body: d == null
      ? Center(child: loading ? const CircularProgressIndicator() : Padding(padding: const EdgeInsets.all(24), child: Column(mainAxisSize: MainAxisSize.min, children: [
          const Icon(Icons.cloud_off, size: 40, color: Colors.grey), const SizedBox(height: 10), Text(error ?? '', textAlign: TextAlign.center), const SizedBox(height: 14),
          FilledButton(onPressed: () => load(fresh: true), child: const Text('Try again')),
          if (isAdminRole) TextButton(onPressed: connect, child: const Text('Connect Google Sheet'))])))
      : Column(children: [
          if (loading) const LinearProgressIndicator(minHeight: 2),
          Expanded(child: TabBarView(children: [PtksEntry(book: d!, onAdded: () => load(fresh: true)), PtksBook(book: d!, onRefresh: () => load(fresh: true)), PtksPrint(book: d!, onRefresh: () => load(fresh: true))]))])));
}

/// Balance on top: red = spent more than received, so this much is still to be paid.
class PtksTotals extends StatelessWidget {
  final num tin, tout; const PtksTotals({super.key, required this.tin, required this.tout});
  @override Widget build(BuildContext c) { final b = tin - tout; final col = b < 0 ? Brand.err : Brand.ok; final muted = Theme.of(c).colorScheme.onSurfaceVariant;
    Widget one(String l, num v, Color k) => Expanded(child: Column(children: [Text(l, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: muted)), const SizedBox(height: 2), FittedBox(child: Text(inr(v), style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: k)))]));
    return Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(children: [
      Text(b < 0 ? 'PENDING TO PAY' : 'BALANCE IN HAND', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: col)),
      FittedBox(child: Text(inr(b.abs()), style: TextStyle(fontSize: 30, fontWeight: FontWeight.w900, color: col))), const Divider(height: 20),
      Row(children: [one('PAYMENT IN', tin, Brand.ok), one('EXPENSE OUT', tout, Brand.err)])])));
  }
}

/// Same form for a new entry and, with [old], for changing one.
class PtksEntry extends StatefulWidget { final Map book; final VoidCallback onAdded; final Map? old; const PtksEntry({super.key, required this.book, required this.onAdded, this.old}); @override State<PtksEntry> createState() => _EntryState(); }
class _EntryState extends State<PtksEntry> with AutomaticKeepAliveClientMixin {
  @override bool get wantKeepAlive => true;
  String side = 'OUT'; DateTime date = DateTime.now(); bool busy = false; bool typeTouched = false; String? last; String? id, idFor;
  final bills = <PtksBill>[];
  final name = TextEditingController(), amount = TextEditingController(), type = TextEditingController(), remarks = TextEditingController();
  final nameF = FocusNode(), typeF = FocusNode();
  @override void initState() { super.initState(); final o = widget.old;
    if (o != null) { side = '${o['side']}'; date = DateTime.parse('${o['date']}'); name.text = '${o['name']}'; final a = o['amount'] as num; amount.text = a == a.roundToDouble() ? '${a.toInt()}' : '$a'; type.text = '${o['type'] ?? ''}'; remarks.text = '${o['remarks'] ?? ''}'; typeTouched = true; bills.addAll([for (final b in (o['bills'] as List? ?? [])) PtksBill(id: '$b')]); }
    name.addListener(_autoType); }
  @override void dispose() { for (final x in [name, amount, type, remarks]) { x.dispose(); } nameF.dispose(); typeF.dispose(); super.dispose(); }

  /// Known name → its last expense type is filled in; a type the person chose stays.
  void _autoType() {
    if (side != 'OUT' || typeTouched) return; final n = name.text.trim().toLowerCase();
    final m = (widget.book['rows'] as List).where((r) => r['side'] == 'OUT' && '${r['name']}'.trim().toLowerCase() == n);
    final t = m.isEmpty ? '' : '${m.first['type'] ?? ''}'; if (type.text != t) type.text = t;
  }
  /// The same entry sent again (slow network) keeps its id, so the sheet adds it only once.
  String _idFor(String body) { if (idFor != body) { idFor = body; id = ptksId(); } return id!; }

  Future<void> _camera() async { final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1800); if (x != null && mounted) setState(() => bills.add(PtksBill(path: x.path))); }
  Future<void> _gallery() async { final r = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: ['jpg', 'jpeg', 'png', 'webp', 'pdf'], allowMultiple: true);
    if (r != null && mounted) setState(() => bills.addAll(r.files.where((f) => f.path != null).take(5 - bills.length).map((f) => PtksBill(path: f.path)))); }

  Future<void> save({bool allow = false}) async {
    final amt = num.tryParse(amount.text.replaceAll(',', '').trim());
    if (name.text.trim().isEmpty) { toast(context, 'Enter the name', error: true); return; }
    if (amt == null || amt <= 0) { toast(context, 'Enter the amount', error: true); return; }
    if (side == 'OUT' && type.text.trim().isEmpty) { toast(context, 'Choose the expense type', error: true); return; }
    final hadBills = (widget.old?['bills'] as List? ?? []).isNotEmpty;
    FocusScope.of(context).unfocus(); setState(() => busy = true);
    // photos go first; one that is already up is not sent again
    if (side == 'OUT') { try { for (final b in bills) { b.id ??= '${(await Api.I.upload('/ptks/bill', File(b.path!)))['id']}'; } }
      catch (e) { if (mounted) { setState(() => busy = false); toast(context, e is ApiException ? e.message : 'The bill photo did not go up. Check the internet and tap DONE again.', error: true); } return; } if (!mounted) return; }
    final body = {'side': side, 'date': ymd(date), 'name': name.text.trim(), 'amount': amt, if (side == 'OUT') 'type': type.text.trim(), if (remarks.text.trim().isNotEmpty) 'remarks': remarks.text.trim(), if (side == 'OUT' && (bills.isNotEmpty || hadBills)) 'bills': [for (final b in bills) b.id]};
    var ask = '';
    try {
      final r = await Api.I.post(widget.old == null ? '/ptks/entry' : '/ptks/entry/edit', {...body, 'id': _idFor('$body'), if (allow) 'allow_duplicate': true, if (widget.old != null) 'old': ptksOld(widget.old!)});
      if (!mounted) return; if (widget.old != null) { toast(context, 'Saved in ${r['tab']} ✓'); Navigator.pop(context, true); return; }
      setState(() { last = '${DateFormat('dd-MM-yyyy').format(date)}, ${name.text.trim()}, ${inr(amt)} → ${r['tab']}'; idFor = null; typeTouched = false; name.clear(); amount.clear(); type.clear(); remarks.clear(); bills.clear(); });
      toast(context, 'Added to ${r['tab']} ✓'); widget.onAdded();
    } on ApiException catch (e) { if (e.status == 409) { ask = e.message; } else if (mounted) { toast(context, e.message, error: true); } }
    catch (_) { if (mounted) toast(context, 'No answer from the internet. Tap DONE again: the entry is added only once.', error: true); }
    finally { if (mounted) setState(() => busy = false); }
    if (ask.isEmpty || !mounted) return;
    final yes = await showDialog<bool>(context: context, builder: (c) => AlertDialog(title: const Text('Duplicate entry'), content: Text('This entry is already in the sheet.\n$ask\n\nAdd it again?'),
      actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('No')), TextButton(onPressed: () => Navigator.pop(c, true), child: const Text('Yes, add'))]));
    if (yes == true && mounted) save(allow: true);
  }

  /// Pick from the list or type anything.
  Widget _pick(String label, IconData icon, TextEditingController t, FocusNode f, List options, {VoidCallback? touched}) => RawAutocomplete<String>(textEditingController: t, focusNode: f,
    optionsBuilder: (v) { final q = v.text.trim().toLowerCase(); final l = options.map((x) => '$x'); return q.isEmpty || options.contains(v.text) ? l : l.where((x) => x.toLowerCase().contains(q)); },
    onSelected: (_) { touched?.call(); f.unfocus(); },
    fieldViewBuilder: (c, ctl, fn, _) => TextField(controller: ctl, focusNode: fn, textCapitalization: TextCapitalization.words, onChanged: (_) => touched?.call(), decoration: InputDecoration(labelText: label, hintText: 'Choose or type', prefixIcon: Icon(icon), suffixIcon: const Icon(Icons.arrow_drop_down))),
    optionsViewBuilder: (c, on, opts) => Align(alignment: Alignment.topLeft, child: Material(elevation: 6, borderRadius: BorderRadius.circular(14), child: ConstrainedBox(constraints: BoxConstraints(maxHeight: 230, maxWidth: min(732, MediaQuery.of(c).size.width - 56)),
      child: ListView(padding: EdgeInsets.zero, shrinkWrap: true, children: [for (final o in opts) ListTile(dense: true, title: Text(o), onTap: () => on(o))])))));

  @override Widget build(BuildContext c) { super.build(c); final out = side == 'OUT'; final col = out ? Brand.err : Brand.ok; const gap = SizedBox(height: 12);
    Widget half(String v, String l, IconData i, Color k) => Expanded(child: InkWell(borderRadius: BorderRadius.circular(14), onTap: busy ? null : () => setState(() { if (side != v) { side = v; name.clear(); type.clear(); typeTouched = false; } }),
      child: Container(padding: const EdgeInsets.symmetric(vertical: 13), decoration: BoxDecoration(color: side == v ? k : k.withValues(alpha: .1), borderRadius: BorderRadius.circular(14)),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(i, size: 18, color: side == v ? Colors.white : k), const SizedBox(width: 6), Text(l, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: side == v ? Colors.white : k))]))));
    return ListView(padding: const EdgeInsets.fromLTRB(14, 14, 14, 28), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (widget.old == null) ...[PtksTotals(tin: widget.book['total_in'] as num, tout: widget.book['total_out'] as num), gap],
      Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [half('IN', 'PAYMENT IN', Icons.south_west, Brand.ok), const SizedBox(width: 10), half('OUT', 'EXPENSE OUT', Icons.north_east, Brand.err)]), gap,
        InkWell(key: const ValueKey('ptks_date'), borderRadius: BorderRadius.circular(14), onTap: busy ? null : () async { final p = await showDatePicker(context: c, initialDate: date, firstDate: DateTime(2025, 12), lastDate: DateTime(2027, 12, 31)); if (p != null) setState(() => date = p); },
          child: InputDecorator(decoration: const InputDecoration(labelText: 'Date', prefixIcon: Icon(Icons.calendar_month)), child: Text(DateFormat('dd-MM-yyyy, EEEE').format(date), style: const TextStyle(fontWeight: FontWeight.w700)))), gap,
        _pick(out ? 'Paid to' : 'Received from', Icons.person_outline, name, nameF, (out ? widget.book['names_out'] : widget.book['names_in']) as List), gap,
        TextField(controller: amount, keyboardType: const TextInputType.numberWithOptions(decimal: true), inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[\d.,]'))], style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800), decoration: const InputDecoration(labelText: 'Amount', prefixIcon: Icon(Icons.currency_rupee))), gap,
        if (out) ...[_pick('Expense type', Icons.category_outlined, type, typeF, widget.book['types'] as List, touched: () => typeTouched = true), gap],
        TextField(controller: remarks, maxLines: 2, minLines: 1, decoration: InputDecoration(labelText: 'Remarks', prefixIcon: const Icon(Icons.notes), suffixIcon: MicButton(controller: remarks))), gap,
        if (out && widget.book['bill_photos'] == true) ...[
          Row(children: [Expanded(child: OutlinedButton.icon(onPressed: busy || bills.length >= 5 ? null : _camera, icon: const Icon(Icons.photo_camera), label: const Text('Bill photo'))), const SizedBox(width: 10),
            Expanded(child: OutlinedButton.icon(onPressed: busy || bills.length >= 5 ? null : _gallery, icon: const Icon(Icons.upload_file), label: const Text('Gallery / PDF')))]),
          if (bills.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 10), child: Wrap(spacing: 10, runSpacing: 10, children: [for (final b in bills) Stack(clipBehavior: Clip.none, children: [
            InkWell(onTap: () => openPtksBill(c, b), child: ClipRRect(borderRadius: BorderRadius.circular(12), child: Container(width: 76, height: 76, color: Brand.navy2.withValues(alpha: .08), child: b.path != null && !b.path!.toLowerCase().endsWith('.pdf') ? Image.file(File(b.path!), fit: BoxFit.cover, errorBuilder: (_, __, ___) => const Icon(Icons.receipt_long)) : const Icon(Icons.receipt_long)))),
            Positioned(right: -8, top: -8, child: InkWell(onTap: busy ? null : () => setState(() => bills.remove(b)), child: const CircleAvatar(radius: 12, backgroundColor: Brand.err, child: Icon(Icons.close, size: 15, color: Colors.white))))])])),
          const SizedBox(height: 16)],
        FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: col), onPressed: busy ? null : () => save(), icon: busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Icon(Icons.check), label: Text(busy ? 'Saving…' : widget.old == null ? 'DONE' : 'SAVE'))]))),
      if (last != null) ...[gap, Card(color: Brand.ok.withValues(alpha: .1), child: ListTile(leading: const Icon(Icons.check_circle, color: Brand.ok), title: const Text('Last added', style: TextStyle(fontWeight: FontWeight.w800)), subtitle: Text(last!)))],
    ]))]);
  }
}

/// A bill on an entry: just picked on this phone ([path]), already on the server ([id]), or both.
class PtksBill { final String? path; String? id; PtksBill({this.path, this.id}); }

/// Photo: full screen with zoom. PDF: in the phone's PDF app.
Future<void> openPtksBill(BuildContext c, PtksBill b) async {
  try {
    var p = b.path ?? await Api.I.download('/files/${b.id}', 'Bill-${b.id}');
    final f = File(p); final head = await f.openRead(0, 5).expand((x) => x).toList();
    if (String.fromCharCodes(head) == '%PDF-') { if (!p.toLowerCase().endsWith('.pdf')) p = (await f.copy('$p.pdf')).path; await OpenFilex.open(p); return; }
    if (c.mounted) await Navigator.push(c, MaterialPageRoute(builder: (_) => Scaffold(backgroundColor: Colors.black, appBar: AppBar(title: const Text('Bill')), body: Center(child: InteractiveViewer(maxScale: 6, child: Image.file(File(p)))))));
  } catch (e) { if (c.mounted) toast(c, '$e', error: true); }
}

String ptksId() { final r = Random.secure(); final h = List.generate(32, (i) => i == 12 ? '4' : i == 16 ? '89ab'[r.nextInt(4)] : r.nextInt(16).toRadixString(16)).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}'; }
/// What identifies a line: the sheet changes it only when it still holds exactly this.
Map<String, dynamic> ptksOld(Map r) => {for (final k in ['tab', 'line', 'side', 'date', 'name', 'amount']) k: r[k]};

class PtksEditPage extends StatelessWidget { final Map book, row; const PtksEditPage({super.key, required this.book, required this.row});
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: const Text('Edit entry')), body: PtksEntry(book: book, old: row, onAdded: () {})); }

/// Print: one month, the ticked months, or everything together. The PDF is A4; each month starts on its own page.
class PtksPrint extends StatefulWidget { final Map book; final Future<void> Function() onRefresh; const PtksPrint({super.key, required this.book, required this.onRefresh}); @override State<PtksPrint> createState() => _PrintState(); }
class _PrintState extends State<PtksPrint> {
  final pick = <String>{}; bool busy = false;
  Future<void> _print(List<String> m) async { setState(() => busy = true);
    try { final l = [...m]..sort(); final p = await Api.I.download('/ptks/print.pdf?months=${l.isEmpty ? 'all' : l.join(',')}', 'Petty-Cash-${l.isEmpty ? 'All' : l.length == 1 ? l.first : '${l.first}-to-${l.last}'}.pdf');
      final r = await OpenFilex.open(p); if (r.type != ResultType.done && mounted) toast(context, 'Install a PDF app to open and print it', error: true); }
    catch (e) { if (mounted) toast(context, '$e', error: true); } finally { if (mounted) setState(() => busy = false); } }
  @override Widget build(BuildContext c) { final months = (widget.book['months'] as List? ?? []).cast<Map>(); final muted = Theme.of(c).colorScheme.onSurfaceVariant;
    Color col(num v) => v < 0 ? Brand.err : Brand.ok;
    return Column(children: [if (busy) const LinearProgressIndicator(minHeight: 2), Expanded(child: RefreshIndicator(onRefresh: widget.onRefresh, child: ListView(padding: const EdgeInsets.fromLTRB(14, 14, 14, 28), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      FilledButton.icon(onPressed: busy ? null : () => _print(pick.toList()), icon: const Icon(Icons.print), label: Text(busy ? 'Making PDF…' : pick.isEmpty ? 'PRINT ALL MONTHS' : 'PRINT ${pick.length} SELECTED')),
      Padding(padding: const EdgeInsets.symmetric(vertical: 10), child: Text('A4 PDF. Tap the printer for one month, or tick months to print them together.', style: TextStyle(fontSize: 12, color: muted))),
      Card(child: Column(children: [for (final m in months) Row(children: [
        Checkbox(value: pick.contains(m['month']), activeColor: Brand.orange, onChanged: (v) => setState(() => v == true ? pick.add('${m['month']}') : pick.remove('${m['month']}'))),
        Expanded(child: Padding(padding: const EdgeInsets.symmetric(vertical: 10), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [Expanded(child: Text(DateFormat('MMMM yyyy').format(DateTime.parse('${m['month']}-01')), style: const TextStyle(fontWeight: FontWeight.w800))), Text(inr(m['closing']), style: TextStyle(fontWeight: FontWeight.w800, color: col(m['closing'] as num)))]),
          const SizedBox(height: 2), Text('Opening ${inr(m['opening'])}\nIN ${inr(m['tin'])}  ·  OUT ${inr(m['tout'])}', style: TextStyle(fontSize: 12, color: muted))]))),
        IconButton(tooltip: 'Print ${m['month']}', icon: const Icon(Icons.print_outlined, color: Brand.navy2), onPressed: busy ? null : () => _print(['${m['month']}']))])]))]))])))]); }
}

class PtksBook extends StatefulWidget { final Map book; final Future<void> Function() onRefresh; const PtksBook({super.key, required this.book, required this.onRefresh}); @override State<PtksBook> createState() => _BookState(); }
class _BookState extends State<PtksBook> with AutomaticKeepAliveClientMixin {
  @override bool get wantKeepAlive => true;
  String side = '', month = ''; bool byName = false; final q = TextEditingController();
  @override void dispose() { q.dispose(); super.dispose(); }
  /// Tap an entry → change or delete it.
  Future<void> _open(Map r) async {
    final a = await showModalBottomSheet<String>(context: context, builder: (c) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
      ListTile(title: Text('${r['name']}', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text([DateFormat('dd-MM-yyyy').format(DateTime.parse('${r['date']}')), inr(r['amount']), r['type'], r['remarks']].where((x) => x != null && '$x'.isNotEmpty).join(' · '))),
      for (final (i, b) in (r['bills'] as List? ?? []).indexed) ListTile(leading: const Icon(Icons.receipt_long, color: Brand.ok), title: Text('View bill${(r['bills'] as List).length > 1 ? ' ${i + 1}' : ''}'), onTap: () => Navigator.pop(c, 'bill:$b')),
      if (widget.book['bill_photos'] == true && r['side'] == 'OUT' && (r['bills'] as List? ?? []).isEmpty) ListTile(leading: const Icon(Icons.photo_camera_outlined, color: Brand.ok), title: const Text('Add bill photo'), onTap: () => Navigator.pop(c, 'edit')),
      ListTile(leading: const Icon(Icons.edit_outlined, color: Brand.blue), title: const Text('Edit'), onTap: () => Navigator.pop(c, 'edit')),
      ListTile(leading: const Icon(Icons.delete_outline, color: Brand.err), title: const Text('Delete'), onTap: () => Navigator.pop(c, 'delete')), const SizedBox(height: 8)])));
    if (a == null || !mounted) return;
    if (a.startsWith('bill:')) { await openPtksBill(context, PtksBill(id: a.substring(5))); return; }
    if (a == 'edit') { if (await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => PtksEditPage(book: widget.book, row: r))) == true) await widget.onRefresh(); return; }
    final yes = await showDialog<bool>(context: context, builder: (c) => AlertDialog(title: const Text('Delete this entry?'), content: Text('${r['name']}, ${inr(r['amount'])}\nIt is removed from the Google Sheet too.'),
      actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('No')), TextButton(onPressed: () => Navigator.pop(c, true), child: const Text('Yes, delete', style: TextStyle(color: Brand.err)))]));
    if (yes != true || !mounted) return;
    try { await Api.I.post('/ptks/entry/delete', {'id': ptksId(), 'old': ptksOld(r)}); if (mounted) toast(context, 'Deleted ✓'); } catch (e) { if (mounted) toast(context, '$e', error: true); }
    await widget.onRefresh();
  }
  static String _m(String ym) => DateFormat('MMM yyyy').format(DateTime.parse('$ym-01'));
  @override Widget build(BuildContext c) { super.build(c); final muted = Theme.of(c).colorScheme.onSurfaceVariant;
    final all = (widget.book['rows'] as List).cast<Map>(); final months = {for (final r in all) '${r['date']}'.substring(0, 7)}.toList(); final s = q.text.trim().toLowerCase();
    final rows = all.where((r) => (side.isEmpty || r['side'] == side) && (month.isEmpty || '${r['date']}'.startsWith(month)) && (s.isEmpty || '${r['name']} ${r['type']} ${r['remarks']} ${r['amount']}'.toLowerCase().contains(s))).toList();
    num sum(String k) => rows.where((r) => r['side'] == k).fold<num>(0, (a, r) => a + (r['amount'] as num));
    // one line per name: how much came from / went to this person and how many times
    final names = <String, List>{}; for (final r in rows) { final k = '${r['side']}|${'${r['name']}'.trim().toLowerCase()}'; final g = names.putIfAbsent(k, () => [r['name'], r['side'], 0, 0]); g[2] += r['amount'] as num; g[3] += 1; }
    final people = names.values.toList()..sort((a, b) => (b[2] as num).compareTo(a[2] as num));
    Widget pill(String l, bool on, VoidCallback f) => Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(label: Text(l), selected: on, showCheckmark: false, onSelected: (_) => setState(f)));
    Widget line(String title, String sub, num v, bool inn, {VoidCallback? tap}) => InkWell(onTap: tap, child: Padding(padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 14), child: Row(children: [
      Icon(inn ? Icons.south_west : Icons.north_east, size: 18, color: inn ? Brand.ok : Brand.err), const SizedBox(width: 10),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(title, style: const TextStyle(fontWeight: FontWeight.w700)), Text(sub, style: TextStyle(fontSize: 12, color: muted))])), const SizedBox(width: 8),
      Text(inr(v), style: TextStyle(fontWeight: FontWeight.w800, color: inn ? Brand.ok : Brand.err))])));
    return RefreshIndicator(onRefresh: widget.onRefresh, child: CustomScrollView(physics: const AlwaysScrollableScrollPhysics(), slivers: [
      SliverPadding(padding: const EdgeInsets.fromLTRB(14, 14, 14, 6), sliver: SliverToBoxAdapter(child: Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        PtksTotals(tin: sum('IN'), tout: sum('OUT')), const SizedBox(height: 12),
        TextField(controller: q, onChanged: (_) => setState(() {}), decoration: InputDecoration(hintText: 'Search name, type, remarks, amount', prefixIcon: const Icon(Icons.search), suffixIcon: s.isEmpty ? null : IconButton(icon: const Icon(Icons.close), onPressed: () => setState(q.clear)))), const SizedBox(height: 10),
        DropdownButtonFormField<String>(value: month, decoration: const InputDecoration(prefixIcon: Icon(Icons.calendar_month)), items: [const DropdownMenuItem(value: '', child: Text('All months')), for (final m in months) DropdownMenuItem(value: m, child: Text(_m(m)))], onChanged: (v) => setState(() => month = v ?? '')), const SizedBox(height: 10),
        SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [pill('All', side.isEmpty, () => side = ''), pill('IN', side == 'IN', () => side = 'IN'), pill('OUT', side == 'OUT', () => side = 'OUT'), pill('Name wise', byName, () => byName = !byName)])),
        Padding(padding: const EdgeInsets.only(top: 8), child: Text(byName ? '${people.length} ${people.length == 1 ? 'name' : 'names'}' : '${rows.length} entries', style: TextStyle(fontSize: 12, color: muted)))])))),
      SliverPadding(padding: const EdgeInsets.fromLTRB(14, 0, 14, 28), sliver: SliverList.builder(itemCount: byName ? people.length : rows.length, itemBuilder: (c, i) {
        if (byName) { final g = people[i]; return Constrained(child: line('${g[0]}', '${g[3]} ${g[3] == 1 ? 'entry' : 'entries'}', g[2] as num, g[1] == 'IN', tap: () => setState(() { q.text = '${g[0]}'; side = g[1] as String; byName = false; }))); }
        final r = rows[i]; return Constrained(child: line('${r['name']}', [DateFormat('dd-MM-yyyy').format(DateTime.parse('${r['date']}')), r['type'], r['remarks'], if ((r['bills'] as List? ?? []).isNotEmpty) '📎 Bill'].where((x) => x != null && '$x'.isNotEmpty).join(' · '), r['amount'] as num, r['side'] == 'IN', tap: () => _open(r))); }))]));
  }
}

/// Super Admin / Admin: link the app to the sheet once.
class PtksConnectPage extends StatefulWidget { const PtksConnectPage({super.key}); @override State<PtksConnectPage> createState() => _ConnectState(); }
class _ConnectState extends State<PtksConnectPage> {
  final url = TextEditingController(), key = TextEditingController(); bool busy = false; Map? s;
  @override void initState() { super.initState(); Api.I.get('/ptks/settings').then((r) { if (mounted) setState(() { s = r as Map; url.text = '${r['url'] ?? ''}'; }); }).catchError((_) {}); }
  @override void dispose() { url.dispose(); key.dispose(); super.dispose(); }
  Future<void> save() async { setState(() => busy = true);
    try { await Api.I.post('/ptks/settings', {'url': url.text.trim(), 'key': key.text.trim()}); if (mounted) { toast(context, 'Connected ✓'); Navigator.pop(context, true); } }
    catch (e) { if (mounted) toast(context, '$e', error: true); } finally { if (mounted) setState(() => busy = false); } }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: const Text('Connect Google Sheet')), body: ListView(padding: const EdgeInsets.all(14), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    if (s?['connected'] == true) Padding(padding: const EdgeInsets.only(bottom: 14), child: Row(children: [const Icon(Icons.check_circle, color: Brand.ok), const SizedBox(width: 8), Expanded(child: Text('Connected: ${s?['sheet'] ?? 'Google Sheet'}', style: const TextStyle(fontWeight: FontWeight.w700)))])),
    TextField(controller: url, autocorrect: false, maxLines: 3, minLines: 1, decoration: const InputDecoration(labelText: 'Web app link', hintText: 'https://script.google.com/macros/s/…/exec')), const SizedBox(height: 12),
    TextField(controller: key, autocorrect: false, decoration: const InputDecoration(labelText: 'Key', hintText: 'PTKS-…')), const SizedBox(height: 16),
    FilledButton(onPressed: busy ? null : save, child: Text(busy ? 'Checking…' : 'Check and save'))]))]));
}
