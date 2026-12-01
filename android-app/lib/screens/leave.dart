import 'dart:async';
import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';
import '../core/lang.dart';

/// Leave module (Shree Deshik Infra leave policy): balances, apply (CL / SL / EL / CO / ML / PL / LWP, half day, WFH, permissions),
/// emergency requests, comp-off claims, request status with approval trail, balance history, and a team view for managers.
const kinds = {'full_day': 'Full day', 'half_day': 'Half day', 'wfh': 'WFH', 'hourly': 'Hourly', 'late_arrival': 'Late coming', 'early_departure': 'Early going', 'short_break': 'Short break', 'emergency': 'Emergency'};
const applyKinds = ['full_day', 'half_day', 'wfh', 'hourly', 'late_arrival', 'early_departure'];
const entryLabel = {'opening': 'Opening balance', 'annual_credit': 'Credited (1 Jan)', 'joining_credit': 'Joining credit', 'el_accrual': 'EL earned', 'carry_forward': 'Brought forward', 'carried_out': 'Carried to next year',
  'lapse': 'Lapsed (31 Dec)', 'cap_excess': 'Lapsed above limit', 'encashment_due': 'Encashment due', 'debit': 'Leave taken', 'reversal': 'Cancelled – returned', 'adjustment': 'HR adjustment', 'grant': 'Granted by HR',
  'comp_off_credit': 'Comp-off earned', 'comp_off_expiry': 'Comp-off expired', 'encashment': 'Encashed'};
num n(dynamic v) => num.tryParse('${v ?? 0}') ?? 0;
String fmtN(dynamic v) { final x = n(v); return x == x.roundToDouble() ? '${x.toInt()}' : '$x'; }

class LeaveScreen extends StatefulWidget { final String? start; final List perms; const LeaveScreen({super.key, this.start, this.perms = const []}); @override State<LeaveScreen> createState() => _S(); }
class _S extends State<LeaveScreen> {
  int k = 0; String filter = 'all'; bool team = false;
  bool get canTeam => widget.perms.contains('*') || ['leave.team', 'leave.manage'].any(widget.perms.contains);
  @override void didUpdateWidget(LeaveScreen o) { super.didUpdateWidget(o); if (widget.start != null && widget.start != o.start && kinds.containsKey(widget.start)) WidgetsBinding.instance.addPostFrameCallback((_) => _apply(context, widget.start!)); }
  static const _grad = [[Color(0xFF2563EB), Color(0xFF1E40AF)], [Color(0xFFDC2626), Color(0xFF991B1B)], [Color(0xFF12A150), Color(0xFF0B7A3B)], [Color(0xFF7C3AED), Color(0xFF5B21B6)], [Color(0xFFE06A37), Color(0xFFC24E1C)], [Color(0xFF0E9384), Color(0xFF0B6B60)]];

  @override Widget build(BuildContext c) {
    return Scaffold(body: Column(children: [
      PageTitle(L.t('Leave'), sub: 'Balance as on ${dmy(ymd(DateTime.now()))}'),
      if (canTeam) Padding(padding: const EdgeInsets.fromLTRB(14, 8, 14, 0), child: SegmentedButton<bool>(segments: [ButtonSegment(value: false, label: Text(L.t('My leave')), icon: const Icon(Icons.person_outline)), ButtonSegment(value: true, label: Text(L.t('My team')), icon: const Icon(Icons.groups_outlined))], selected: {team}, onSelectionChanged: (s) => setState(() => team = s.first))),
      Expanded(child: team ? const _Team() : _mine(c)),
    ]));
  }

  Widget _mine(BuildContext c) {
    final muted = Theme.of(c).colorScheme.onSurfaceVariant;
    return Loader<List>(key: ValueKey(k), load: () async => [await Api.I.get('/me/leave/dashboard'), await Api.I.get('/me/leave'), await Api.I.get('/me/comp-off').catchError((_) => [])], builder: (c, d, reload) {
      final dash = Map<String, dynamic>.from(d[0] as Map); final counts = Map<String, dynamic>.from((dash['counts'] ?? {}) as Map);
      final bals = List.from(dash['balances'] ?? []).where((b) => b['deducts_balance'] == true && (n(b['available']) > 0 || n(b['allocated']) > 0 || ['CL', 'SL', 'EL', 'CO'].contains(b['code']))).toList();
      final co = List.from(d[2] ?? []);
      final reqs = (d[1] as List).where((l) => filter == 'all' || (filter == 'leave' ? ['full_day', 'half_day', 'emergency'].contains(l['request_kind']) : filter == 'wfh' ? l['request_kind'] == 'wfh' : filter == 'permission' ? ['hourly', 'late_arrival', 'early_departure', 'short_break'].contains(l['request_kind']) : l['status'] == 'pending')).toList();
      return ListView(padding: const EdgeInsets.symmetric(vertical: 14), children: [
        SizedBox(height: 122, child: ListView.separated(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 14), itemCount: bals.length, separatorBuilder: (_, __) => const SizedBox(width: 10), itemBuilder: (_, i) {
          final b = bals[i]; final g = _grad[i % _grad.length]; final av = n(b['available']), al = n(b['allocated']); final isCo = b['credit_mode'] == 'comp_off';
          return Container(width: 146, padding: const EdgeInsets.all(13), decoration: BoxDecoration(gradient: LinearGradient(colors: g, begin: Alignment.topLeft, end: Alignment.bottomRight), borderRadius: BorderRadius.circular(18)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${b['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white70, fontSize: 11.5)), const Spacer(),
              Text.rich(TextSpan(children: [TextSpan(text: fmtN(av), style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w800)), if (!isCo && al > 0) TextSpan(text: ' / ${fmtN(al)}', style: const TextStyle(fontSize: 12, color: Colors.white70))]), style: const TextStyle(color: Colors.white)),
              Text(n(b['pending']) > 0 ? '${fmtN(b['pending'])} pending' : isCo ? (b['next_expiry'] != null ? 'till ${dmy(b['next_expiry'])}' : 'work on off-day to earn') : 'used ${fmtN(b['used'])}', maxLines: 1, style: const TextStyle(color: Colors.white70, fontSize: 11)),
              const SizedBox(height: 5), ClipRRect(borderRadius: BorderRadius.circular(6), child: LinearProgressIndicator(value: isCo ? (av > 0 ? 1.0 : 0.0) : (av / (al == 0 ? 1 : al)).clamp(0, 1).toDouble(), minHeight: 5, backgroundColor: Colors.white24, color: Colors.white))]));
        })),
        Padding(padding: const EdgeInsets.fromLTRB(14, 12, 14, 0), child: Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [for (final s in [('Pending', counts['pending'], Colors.orange), ('Approved', counts['approved'], Colors.green), ('Rejected', counts['rejected'], Colors.red), ('LWP days', dash['lwp_days'], Colors.blueGrey)])
            Expanded(child: Card(margin: const EdgeInsets.symmetric(horizontal: 3), child: Padding(padding: const EdgeInsets.symmetric(vertical: 10), child: Column(children: [Text(fmtN(s.$2), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: s.$3)), Text(L.t(s.$1), style: TextStyle(fontSize: 11, color: muted))]))))]),
          if (n(dash['unauthorized_open']) > 0) Card(color: Colors.red.withValues(alpha: .08), child: ListTile(leading: const Icon(Icons.warning_amber_rounded, color: Colors.red), title: Text('${fmtN(dash['unauthorized_open'])} day(s) absent without leave', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)), subtitle: Text(L.t('Apply leave for those dates or give your explanation to HR'), style: const TextStyle(fontSize: 12)))),
          const SizedBox(height: 10),
          Row(children: [Expanded(child: FilledButton.icon(onPressed: () => _apply(c, 'full_day'), icon: const Icon(Icons.add), label: Text(L.t('Apply leave / WFH')))), const SizedBox(width: 8),
            OutlinedButton.icon(onPressed: () => _claim(c), icon: const Icon(Icons.event_available_outlined), label: Text(L.t('Comp-off')))]),
          const SizedBox(height: 14),
          SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [for (final e in const {'all': 'All', 'pending': 'Pending', 'leave': 'Leave', 'wfh': 'WFH', 'permission': 'Permission'}.entries) Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(label: Text(L.t(e.value)), selected: filter == e.key, showCheckmark: false, selectedColor: Brand.orange.withValues(alpha: .15), labelStyle: TextStyle(fontWeight: FontWeight.w700, color: filter == e.key ? Brand.orange : null), onSelected: (_) => setState(() => filter = e.key)))])),
          const SizedBox(height: 10), Row(children: [Expanded(child: Section(L.t('My requests'))), TextButton.icon(onPressed: () => _ledger(c), icon: const Icon(Icons.history, size: 18), label: Text(L.t('Balance history')))]),
          Card(child: Column(children: [if (reqs.isEmpty) Padding(padding: const EdgeInsets.all(22), child: Text(L.t('No requests yet'))),
            for (final l in reqs) ListTile(
              onTap: () => _detail(c, l), onLongPress: l['status'] == 'pending' ? () => _detail(c, l) : null,
              leading: IconBox(l['status'] == 'approved' ? Icons.check_circle_outline : l['status'] == 'rejected' ? Icons.cancel_outlined : l['status'] == 'cancelled' ? Icons.block : Icons.hourglass_top, statusColor('${l['status']}'), size: 40),
              title: Text('${kinds[l['request_kind']] ?? l['request_kind']}${l['type_name'] != null ? ' · ${l['type_name']}' : ''}${l['hours'] != null ? ' · ${l['hours']} h' : ''}${l['is_emergency'] == true ? ' · 🚨' : ''}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
              subtitle: Text('${l['request_no'] != null ? '${l['request_no']} · ' : ''}${dmy(l['from_date'])}${l['to_date'] != l['from_date'] ? ' – ${dmy(l['to_date'])}' : ''}${n(l['days']) > 0 ? ' · ${fmtN(l['days'])} d' : ''}', maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: muted)),
              trailing: chip('${l['status']}'))])),
          if (co.isNotEmpty) ...[const SizedBox(height: 14), Section(L.t('Compensatory off')),
            Card(child: Column(children: [for (final x in co) ListTile(dense: true, leading: IconBox(Icons.event_available, statusColor('${x['status']}'), size: 36),
              title: Text('${dmy(x['work_date'])} · ${'${x['day_kind']}'.replaceAll('_', ' ')} · ${fmtN(x['days'])} d', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
              subtitle: Text(x['status'] == 'approved' ? '${fmtN(x['remaining'])} left · valid till ${dmy(x['expires_on'])}${x['double_wages_amount'] != null ? ' · double wages ${inr(x['double_wages_amount'])}' : ''}' : '${x['reason'] ?? ''}', style: TextStyle(fontSize: 12, color: muted)),
              trailing: chip('${x['status']}'))]))],
          const SizedBox(height: 10),
          Text(L.t('CL & SL: 7 days each, credited 1 Jan, lapse 31 Dec. EL: 1 day for every 20 days worked (240+ days in the year), max 63.'), textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, color: muted)),
        ])))]);
    });
  }

  Future<void> _detail(BuildContext c, Map l) async {
    List trail = []; try { trail = List.from(await Api.I.get('/me/leave/${l['id']}/trail')); } catch (_) {}
    if (!c.mounted) return;
    final today = ymd(DateTime.now()); final canCancel = l['status'] == 'pending' || (l['status'] == 'approved' && '${l['from_date']}'.compareTo(today) > 0);
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => Padding(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('${l['request_no'] ?? L.t('Request')}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
      Text('${kinds[l['request_kind']] ?? ''}${l['type_name'] != null ? ' · ${l['type_name']}' : ''} · ${dmy(l['from_date'])}${l['to_date'] != l['from_date'] ? ' – ${dmy(l['to_date'])}' : ''}'),
      if ((l['reason'] ?? '').toString().isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text('${l['reason']}', style: const TextStyle(fontStyle: FontStyle.italic))),
      const SizedBox(height: 10),
      for (final s in trail) ListTile(dense: true, contentPadding: EdgeInsets.zero, leading: IconBox(s['status'] == 'approved' ? Icons.check : s['status'] == 'rejected' ? Icons.close : Icons.schedule, statusColor('${s['status']}'), size: 34),
        title: Text('Level ${n(s['step_index']).toInt() + 1}: ${'${s['approver_kind']}'.replaceAll('_', ' ')}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('${s['comment'] ?? ''}'), trailing: chip('${s['status']}')),
      if (trail.isEmpty && l['decision_comment'] != null) Text('${l['decision_comment']}'),
      if (canCancel) Padding(padding: const EdgeInsets.only(top: 12), child: OutlinedButton.icon(style: OutlinedButton.styleFrom(foregroundColor: Colors.red), onPressed: () async {
        try { await Api.I.post('/me/leave/${l['id']}/cancel', {'reason': 'Cancelled by employee'}); if (c.mounted) { Navigator.pop(c); toast(c, L.t('Cancelled – days returned to your balance')); } setState(() => k++); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); }
      }, icon: const Icon(Icons.undo), label: Text(L.t('Cancel request')))),
    ])));
  }

  Future<void> _ledger(BuildContext c) async {
    List rows = []; try { rows = List.from(await Api.I.get('/me/leave/ledger')); } catch (_) {}
    if (!c.mounted) return;
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => DraggableScrollableSheet(expand: false, initialChildSize: .7, builder: (c, sc) => ListView(controller: sc, padding: const EdgeInsets.fromLTRB(16, 0, 16, 20), children: [
      Text(L.t('Balance history'), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 6),
      if (rows.isEmpty) Padding(padding: const EdgeInsets.all(20), child: Text(L.t('No entries yet'))),
      for (final r in rows) ListTile(dense: true, contentPadding: EdgeInsets.zero, leading: CircleAvatar(radius: 18, child: Text('${r['code']}', style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w800))),
        title: Text(entryLabel[r['entry_type']] ?? '${r['entry_type']}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('${dmy(r['created_at'])}${r['note'] != null ? ' · ${r['note']}' : ''}', maxLines: 2, overflow: TextOverflow.ellipsis),
        trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [Text('${n(r['days']) > 0 ? '+' : ''}${fmtN(r['days'])}', style: TextStyle(fontWeight: FontWeight.w800, color: n(r['days']) < 0 ? Colors.red : Colors.green)), Text('bal ${fmtN(r['running_balance'])}', style: const TextStyle(fontSize: 11))])),
    ])));
  }

  Future<void> _claim(BuildContext c) async {
    DateTime? day; num? days; final reason = TextEditingController();
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Claim compensatory off'), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
      Text(L.t('For approved work on your weekly off or a holiday. Attendance must be punched that day.'), style: const TextStyle(fontSize: 12.5)),
      ListTile(contentPadding: EdgeInsets.zero, title: Text(day == null ? L.t('Select the day you worked') : dmy(ymd(day!))), trailing: const Icon(Icons.calendar_month), onTap: () async {
        final d = await showDatePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 30)), lastDate: DateTime.now(), initialDate: DateTime.now()); if (d != null) set(() => day = d); }),
      Wrap(spacing: 6, children: [for (final o in [(null, 'As per hours'), (1, '1 day'), (0.5, '½ day')]) ChoiceChip(label: Text(o.$2), selected: days == o.$1, onSelected: (_) => set(() => days = o.$1))]),
      TextField(controller: reason, decoration: InputDecoration(labelText: L.t('Work done / who asked'), suffixIcon: MicButton(controller: reason)), maxLines: 2), const SizedBox(height: 12),
      FilledButton(onPressed: day == null ? null : () async {
        try { await Api.I.post('/me/comp-off', {'work_date': ymd(day!), 'days': days, 'reason': reason.text}..removeWhere((k, v) => v == null)); if (c.mounted) { Navigator.pop(c); toast(c, L.t('Comp-off claim sent for approval')); } setState(() => k++); }
        catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }, child: Text(L.t('Submit claim')))]))));
  }

  Future<void> _apply(BuildContext c, String kind) async {
    final r = await showModalBottomSheet(context: c, isScrollControlled: true, useSafeArea: true, builder: (_) => ApplySheet(kind: kind));
    if (r is Map && c.mounted) { setState(() => k++); await LeaveNews.sent(c, r); }
  }
}

/// Manager view: who is away, upcoming leave, team balances (Project Manager / Site Supervisor / Department Head).
class _Team extends StatelessWidget {
  const _Team();
  @override Widget build(BuildContext c) {
    final muted = Theme.of(c).colorScheme.onSurfaceVariant;
    return Loader<Map>(load: () async => Map.from(await Api.I.get('/leave/team/dashboard')), builder: (c, d, reload) {
      final away = [...List.from(d['on_leave_today'] ?? []), ...List.from(d['wfh_today'] ?? [])]; final up = List.from(d['upcoming'] ?? []); final teamList = List.from(d['team'] ?? []); final pend = List.from(d['pending_approvals'] ?? []);
      return ListView(padding: const EdgeInsets.all(14), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [for (final s in [('Team', d['team_size'], Colors.blueGrey), ('On leave', List.from(d['on_leave_today'] ?? []).length, Colors.orange), ('WFH', List.from(d['wfh_today'] ?? []).length, Colors.blue), ('To approve', pend.length, Colors.red)])
          Expanded(child: Card(margin: const EdgeInsets.symmetric(horizontal: 3), child: Padding(padding: const EdgeInsets.symmetric(vertical: 10), child: Column(children: [Text(fmtN(s.$2), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: s.$3)), Text(L.t(s.$1), style: TextStyle(fontSize: 11, color: muted))]))))]),
        if (pend.isNotEmpty) ...[const SizedBox(height: 12), Section(L.t('Waiting for your decision')), Card(child: Column(children: [for (final t in pend) ListTile(dense: true, leading: const Icon(Icons.inbox_outlined), title: Text('${t['title']}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)), subtitle: Text('${t['summary']?['reason'] ?? ''}${t['summary']?['emergency'] == true ? ' · EMERGENCY' : ''}'))])),
          Text(L.t('Open Approvals to approve or reject'), textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, color: muted))],
        const SizedBox(height: 12), Section(L.t('Away today')),
        Card(child: Column(children: [if (away.isEmpty) Padding(padding: const EdgeInsets.all(18), child: Text(L.t('Everyone is in today'))),
          for (final l in away) ListTile(dense: true, leading: IconBox(l['request_kind'] == 'wfh' ? Icons.home_work_outlined : Icons.flight_takeoff, l['request_kind'] == 'wfh' ? Colors.blue : Colors.orange, size: 34), title: Text('${l['name']}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text(l['request_kind'] == 'wfh' ? 'Work from home' : '${l['code'] ?? ''}${l['half_day_session'] != null ? ' · half day' : ''}'))])),
        const SizedBox(height: 12), Section(L.t('Next 30 days')),
        Card(child: Column(children: [if (up.isEmpty) Padding(padding: const EdgeInsets.all(18), child: Text(L.t('No leave planned'))),
          for (final l in up) ListTile(dense: true, title: Text('${l['name']}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('${l['request_kind'] == 'wfh' ? 'WFH' : l['code'] ?? ''} · ${dmy(l['from_date'])}${l['to_date'] != l['from_date'] ? ' – ${dmy(l['to_date'])}' : ''}'), trailing: chip('${l['status']}'))])),
        const SizedBox(height: 12), Section(L.t('Team balances')),
        Card(child: Column(children: [for (final t in teamList) ListTile(dense: true, leading: Avatar(name: '${t['name']}', url: t['photo_file_id'] == null ? null : Api.I.fileUrl('${t['photo_file_id']}'), size: 36), title: Text('${t['name']}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('${t['designation'] ?? ''}${t['site'] != null ? ' · ${t['site']}' : ''}', maxLines: 1, overflow: TextOverflow.ellipsis),
          trailing: Text('CL ${fmtN(t['cl'])}  SL ${fmtN(t['sl'])}\nEL ${fmtN(t['el'])}  CO ${fmtN(t['co'])}', textAlign: TextAlign.right, style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600)))])),
      ]))]);
    });
  }
}


/// Easy apply: choose what you need → which leave → when → reason. A live summary shows working days, holidays not counted,
/// balance left and who will approve, before anything is sent.
class ApplySheet extends StatefulWidget { final String kind; const ApplySheet({super.key, this.kind = 'full_day'}); @override State<ApplySheet> createState() => _ApplyState(); }
class _ApplyState extends State<ApplySheet> {
  List bal = []; String mode = 'leave'; String permKind = 'hourly'; int? type; late DateTime from, to; String? session; double? hours;
  bool emergency = false; File? file; bool busy = false; final reason = TextEditingController();
  Map? prev; String? prevErr; bool loading = false; Timer? _t; int _seq = 0;
  static DateTime _d(DateTime x) => DateTime(x.year, x.month, x.day);
  bool get en => L.lang.value == 'en';
  bool get ranged => mode == 'leave' || mode == 'wfh';
  String get rk => mode == 'leave' ? 'full_day' : mode == 'half' ? 'half_day' : mode == 'wfh' ? 'wfh' : permKind;
  static const _typeColor = {'CL': Color(0xFF2563EB), 'SL': Color(0xFFDC2626), 'EL': Color(0xFF12A150), 'CO': Color(0xFF7C3AED), 'LWP': Color(0xFF6B7280), 'ML': Color(0xFFDB2777), 'PL': Color(0xFF0891B2)};

  @override void initState() {
    super.initState(); from = to = _d(DateTime.now());
    final k = widget.kind;
    if (k == 'half_day') { mode = 'half'; } else if (k == 'wfh') { mode = 'wfh'; } else if (['hourly', 'late_arrival', 'early_departure', 'short_break'].contains(k)) { mode = 'permission'; permKind = k; }
    emergency = k == 'emergency';
    Api.I.get('/me/leave/balances').then((b) {
      if (!mounted) return;
      setState(() {
        bal = List.from(b).where((x) => x['code'] != 'PERM' && x['code'] != 'EMG').toList();
        final cl = bal.cast<Map?>().firstWhere((x) => x?['code'] == 'CL' && n(x?['usable'] ?? x?['available']) > 0, orElse: () => null);
        type = cl?['leave_type_id'] as int?;
      });
      _refresh();
    }).catchError((_) {});
  }
  @override void dispose() { _t?.cancel(); reason.dispose(); super.dispose(); }

  Map<String, dynamic> body() => <String, dynamic>{'request_kind': rk, 'leave_type_id': (mode == 'leave' || mode == 'half') ? type : null, 'from_date': ymd(from), 'to_date': ymd(ranged ? to : from),
    'half_day_session': mode == 'half' ? session : null, 'hours': mode == 'permission' ? hours : null, 'is_emergency': emergency ? true : null}..removeWhere((k, v) => v == null);

  void _refresh() {
    _t?.cancel();
    _t = Timer(const Duration(milliseconds: 350), () async {
      if (((mode == 'leave' || mode == 'half') && type == null) || (mode == 'permission' && hours == null) || (mode == 'half' && session == null)) { if (mounted) setState(() { prev = null; prevErr = null; }); return; }
      final my = ++_seq; if (mounted) setState(() => loading = true);
      try { final p = Map.from(await Api.I.post('/me/leave/preview', body())); if (mounted && my == _seq) setState(() { prev = p; prevErr = null; loading = false; }); }
      catch (e) { if (mounted && my == _seq) setState(() { prev = null; prevErr = e.toString(); loading = false; }); }
    });
  }
  void _set(void Function() f) { setState(f); _refresh(); }
  bool _same(DateTime a, DateTime b) => a.year == b.year && a.month == b.month && a.day == b.day;

  Future<void> _pick() async {
    final now = _d(DateTime.now());
    if (ranged) { final r = await showDateRangePicker(context: context, firstDate: now.subtract(const Duration(days: 30)), lastDate: now.add(const Duration(days: 365)), initialDateRange: DateTimeRange(start: from, end: to)); if (r != null) _set(() { from = r.start; to = r.end; }); }
    else { final d = await showDatePicker(context: context, firstDate: now.subtract(const Duration(days: 30)), lastDate: now.add(const Duration(days: 365)), initialDate: from); if (d != null) _set(() { from = to = d; }); }
  }

  Future<void> _send() async {
    if (reason.text.trim().isEmpty) { toast(context, en ? 'Please write a short reason' : 'कृपया कारण लिखें', error: true); return; }
    if (mode == 'half' && session == null) { toast(context, en ? 'Choose morning or afternoon' : 'सुबह या दोपहर चुनें', error: true); return; }
    setState(() => busy = true);
    try {
      String? att; if (file != null) att = (await Api.I.upload('/me/files?purpose=document', file!))['id'];
      final r = await Api.I.post('/me/leave', {...body(), 'reason': reason.text.trim(), if (att != null) 'attachment_file_id': att});
      if (mounted) Navigator.pop(context, Map<String, dynamic>.from(r));
    } catch (e) { if (mounted) { setState(() => busy = false); toast(context, e.toString(), error: true); } }
  }

  Widget _h(String t) => Padding(padding: const EdgeInsets.only(top: 14, bottom: 8), child: Text(t, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800)));
  Widget _tile({required bool on, required IconData icon, required String text, required VoidCallback tap}) => Padding(padding: const EdgeInsets.symmetric(horizontal: 3), child: InkWell(borderRadius: BorderRadius.circular(14), onTap: tap,
    child: Container(padding: const EdgeInsets.symmetric(vertical: 12), decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), color: on ? Brand.orange.withValues(alpha: .12) : null, border: Border.all(color: on ? Brand.orange : Colors.grey.withValues(alpha: .35), width: on ? 2 : 1)),
      child: Column(children: [Icon(icon, color: on ? Brand.orange : null), const SizedBox(height: 4), Text(text, textAlign: TextAlign.center, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: on ? Brand.orange : null))]))));

  Widget _typeTile(Map b, double w) {
    final on = type == b['leave_type_id']; final left = b['deducts_balance'] == true ? n(b['usable'] ?? b['available']) : null; final col = _typeColor[b['code']] ?? Brand.orange; final empty = left != null && left <= 0;
    return InkWell(borderRadius: BorderRadius.circular(14), onTap: () => _set(() { type = b['leave_type_id'] as int; emergency = false; }), child: Container(width: w, padding: const EdgeInsets.all(11),
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), color: on ? col.withValues(alpha: .10) : null, border: Border.all(color: on ? col : Colors.grey.withValues(alpha: .35), width: on ? 2 : 1)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${b['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w800, color: on ? col : null)),
        Text(left == null ? (b['is_paid'] == true ? (en ? 'Paid' : 'सवेतन') : (en ? 'Unpaid – salary cut' : 'बिना वेतन')) : '${fmtN(left)} ${en ? 'days left' : 'दिन बाकी'}', style: TextStyle(fontSize: 12, color: empty ? Colors.red : null))])));
  }

  Widget _summary() {
    if (prevErr != null) return Card(color: Colors.red.withValues(alpha: .08), child: Padding(padding: const EdgeInsets.all(12), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [const Icon(Icons.info_outline, color: Colors.red), const SizedBox(width: 8), Expanded(child: Text(prevErr!, style: const TextStyle(fontSize: 13.5)))])));
    if (prev == null) return loading ? const LinearProgressIndicator() : const SizedBox.shrink();
    final p = prev!; final ex = List.from(p['excluded'] ?? []); final ap = List.from(p['approvers'] ?? []); final after = p['balance_after'];
    final head = mode == 'wfh' ? '${List.from(p['working_dates'] ?? []).length} ${en ? 'day(s) work from home' : 'दिन घर से काम'}'
      : mode == 'permission' ? '${fmtN(hours)} ${en ? 'hour(s)' : 'घंटे'} · ${kinds[permKind]}'
      : '${fmtN(p['days'])} ${en ? 'day(s)' : 'दिन'} · ${p['leave_type']?['name'] ?? ''}';
    return Card(color: Colors.green.withValues(alpha: .08), child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [const Icon(Icons.check_circle, color: Colors.green, size: 20), const SizedBox(width: 6), Expanded(child: Text(head, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)))]),
      if (ex.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${en ? 'Not counted' : 'नहीं गिना'}: ${ex.map((x) => '${dmy(x['date'])} (${x['why']})').join(', ')}', style: const TextStyle(fontSize: 12.5))),
      if (after != null) Text('${en ? 'Balance left after this' : 'इसके बाद बचेगी'}: ${fmtN(after)}', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: n(after) < 0 ? Colors.red : null)),
      if (p['is_paid'] == false) Text(en ? 'Unpaid leave – salary for these days will be deducted' : 'बिना वेतन – इन दिनों का वेतन कटेगा', style: const TextStyle(fontSize: 12.5, color: Colors.red)),
      if (ap.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${en ? 'Goes for approval to' : 'मंज़ूरी के लिए'}: ${ap.map((a) => List.from(a['names'] ?? []).join(' / ')).join('  →  ')}', style: const TextStyle(fontSize: 12.5))),
    ])));
  }

  @override Widget build(BuildContext c) {
    final today = _d(DateTime.now()); final tomorrow = today.add(const Duration(days: 1));
    final sel = bal.cast<Map?>().firstWhere((b) => b?['leave_type_id'] == type, orElse: () => null);
    final notice = from.difference(today).inDays;
    final canEmergency = sel != null && (mode == 'leave' || mode == 'half') && sel['allow_emergency'] == true && n(sel['min_notice_days']) > 0 && notice < n(sel['min_notice_days']);
    final w = (MediaQuery.of(c).size.width - 44) / 2;
    final reasons = en ? ['Not feeling well', 'Doctor visit', 'Family function', 'Personal work', 'Going to native place', 'Emergency at home'] : ['तबीयत ठीक नहीं', 'डॉक्टर के पास', 'पारिवारिक कार्यक्रम', 'निजी काम', 'गाँव जाना है', 'घर पर इमरजेंसी'];
    return Padding(padding: EdgeInsets.fromLTRB(18, 0, 18, MediaQuery.of(c).viewInsets.bottom + 18), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(en ? 'Apply for leave' : 'छुट्टी के लिए आवेदन', style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
      _h(en ? 'What do you need?' : 'क्या चाहिए?'),
      Row(children: [for (final m in [('leave', Icons.event_busy, en ? 'Leave' : 'छुट्टी'), ('half', Icons.timelapse, en ? 'Half day' : 'आधा दिन'), ('wfh', Icons.home_work_outlined, en ? 'Work from home' : 'घर से काम'), ('permission', Icons.schedule, en ? 'Few hours' : 'कुछ घंटे')])
        Expanded(child: _tile(on: mode == m.$1, icon: m.$2, text: m.$3, tap: () => _set(() { mode = m.$1; if (!ranged) to = from; })))]),
      if (mode == 'leave' || mode == 'half') ...[_h(en ? 'Which leave?' : 'कौन सी छुट्टी?'),
        if (bal.isEmpty) const LinearProgressIndicator(),
        Wrap(spacing: 8, runSpacing: 8, children: [for (final b in bal.where((b) => mode != 'half' || b['allow_half_day'] == true)) _typeTile(b as Map, w)])],
      if (mode == 'permission') ...[_h(en ? 'Type & hours' : 'प्रकार और घंटे'),
        Wrap(spacing: 6, runSpacing: 6, children: [for (final e in const ['hourly', 'late_arrival', 'early_departure']) ChoiceChip(label: Text(L.t(kinds[e]!)), selected: permKind == e, onSelected: (_) => _set(() => permKind = e)),
          for (final h in [1.0, 2.0, 3.0]) ChoiceChip(label: Text('${h.toInt()} ${en ? 'hr' : 'घंटा'}'), selected: hours == h, onSelected: (_) => _set(() => hours = h))])],
      _h(en ? 'When?' : 'कब?'),
      Wrap(spacing: 8, runSpacing: 6, children: [
        ChoiceChip(label: Text(en ? 'Today' : 'आज'), selected: _same(from, today) && _same(to, today), onSelected: (_) => _set(() { from = to = today; })),
        ChoiceChip(label: Text(en ? 'Tomorrow' : 'कल'), selected: _same(from, tomorrow) && _same(to, tomorrow), onSelected: (_) => _set(() { from = to = tomorrow; })),
        ActionChip(avatar: const Icon(Icons.date_range, size: 18), label: Text(ranged ? (en ? 'Choose dates' : 'तारीखें चुनें') : (en ? 'Choose date' : 'तारीख चुनें')), onPressed: _pick)]),
      Padding(padding: const EdgeInsets.only(top: 6), child: Text('${dmy(ymd(from))}${ranged && !_same(from, to) ? '  →  ${dmy(ymd(to))}' : ''}', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800))),
      if (mode == 'half') Padding(padding: const EdgeInsets.only(top: 8), child: Row(children: [
        Expanded(child: _tile(on: session == 'first_half', icon: Icons.wb_sunny_outlined, text: en ? 'Morning\n(before lunch)' : 'सुबह\n(लंच से पहले)', tap: () => _set(() => session = 'first_half'))),
        Expanded(child: _tile(on: session == 'second_half', icon: Icons.wb_twilight, text: en ? 'Afternoon\n(after lunch)' : 'दोपहर\n(लंच के बाद)', tap: () => _set(() => session = 'second_half')))])),
      _h(en ? 'Reason' : 'कारण'),
      Wrap(spacing: 6, runSpacing: 6, children: [for (final r in reasons) ActionChip(label: Text(r, style: const TextStyle(fontSize: 12.5)), onPressed: () => setState(() => reason.text = r))]),
      const SizedBox(height: 6),
      TextField(controller: reason, decoration: InputDecoration(hintText: en ? 'Or type / speak your reason' : 'या कारण लिखें / बोलें', suffixIcon: MicButton(controller: reason)), maxLines: 2),
      if (canEmergency) SwitchListTile(contentPadding: EdgeInsets.zero, value: emergency, onChanged: (v) => _set(() => emergency = v),
        title: Text(en ? 'This is an emergency' : 'यह इमरजेंसी है', style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text(en ? '${sel?['name']} needs ${fmtN(sel?['min_notice_days'])} day(s) notice. Turn on only for a real emergency and inform your manager.' : '${sel?['name']} के लिए ${fmtN(sel?['min_notice_days'])} दिन पहले आवेदन ज़रूरी है। असली इमरजेंसी में ही चालू करें और मैनेजर को बताएं।', style: const TextStyle(fontSize: 12))),
      if (mode == 'wfh') Padding(padding: const EdgeInsets.only(top: 6), child: Text(en ? 'After approval, punch in with WFH and send your daily work report.' : 'मंज़ूरी के बाद WFH से पंच करें और रोज़ का काम रिपोर्ट भेजें।', style: const TextStyle(fontSize: 12.5))),
      const SizedBox(height: 10), _summary(),
      TextButton.icon(onPressed: () async { final r = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png']); if (r?.files.single.path != null) setState(() => file = File(r!.files.single.path!)); },
        icon: Icon(Icons.attach_file, color: prev?['needs_document'] == true && file == null ? Colors.red : null),
        label: Text(file != null ? file!.path.split('/').last : prev?['needs_document'] == true ? (en ? 'Attach medical certificate (required)' : 'मेडिकल सर्टिफिकेट लगाएं (ज़रूरी)') : (en ? 'Attach document (optional)' : 'दस्तावेज़ लगाएं (वैकल्पिक)'))),
      SizedBox(height: 52, child: FilledButton.icon(onPressed: busy || prevErr != null ? null : _send, icon: busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Icon(Icons.send),
        label: Text(en ? 'Send request' : 'आवेदन भेजें', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)))),
    ])));
  }
}

/// Popups: "Request sent" right after applying, and "Congratulations, leave approved" (or "not approved") as soon as
/// the decision is made — checked when the app opens, comes back to the screen, and every minute while it is open.
class LeaveNews {
  static bool _busy = false;
  static bool get _en => L.lang.value == 'en';
  static String _when(Map r) => '${dmy(r['from_date'])}${r['to_date'] != null && r['to_date'] != r['from_date'] ? ' – ${dmy(r['to_date'])}' : ''}';

  static Future<void> sent(BuildContext context, Map r) async {
    final ap = List.from(r['approvers'] ?? []); final first = ap.where((a) => a['status'] == 'pending').map((a) => '${a['name']}').toList();
    final direct = r['status'] == 'approved';
    await showDialog(context: context, builder: (c) => _card(c, colors: const [Color(0xFF2563EB), Color(0xFF1E3A8A)], emoji: '📨 ✅', title: _en ? 'Request sent!' : 'आवेदन भेज दिया गया!', lines: [
      '${r['request_no'] ?? ''}',
      '${kinds[r['request_kind']] ?? ''} · ${_when(r)}${n(r['days']) > 0 ? ' · ${fmtN(r['days'])} ${_en ? 'day(s)' : 'दिन'}' : ''}',
      if (first.isNotEmpty) '${_en ? 'Sent for approval to' : 'मंज़ूरी के लिए भेजा गया'}: ${first.join(', ')}',
      direct ? (_en ? 'Already approved.' : 'मंज़ूर हो चुका है।') : (_en ? 'You will see a message here as soon as it is approved.' : 'मंज़ूर होते ही आपको यहीं सूचना मिलेगी।'),
    ], button: 'OK 👍'));
  }

  static Future<void> check(BuildContext context) async {
    if (_busy) return; _busy = true;
    try {
      final u = Map<String, dynamic>.from(await Api.I.get('/me/leave/updates'));
      final leave = List.from(u['leave'] ?? []); final co = List.from(u['comp_off'] ?? []);
      if (leave.isEmpty && co.isEmpty) return;
      for (final l in leave) {
        if (!context.mounted) return;
        final ok = l['status'] == 'approved'; final what = l['request_kind'] == 'wfh' ? (_en ? 'Work from home' : 'घर से काम') : '${l['type_name'] ?? kinds[l['request_kind']] ?? ''}';
        await showDialog(context: context, builder: (c) => ok
          ? _card(c, colors: const [Color(0xFF12A150), Color(0xFF065F46)], emoji: '🎉 ✅ 🎉', title: _en ? 'Congratulations!\nYour leave is approved' : 'बधाई हो!\nआपकी छुट्टी मंज़ूर हो गई', lines: [
              '$what · ${_when(l)}${n(l['days']) > 0 ? ' · ${fmtN(l['days'])} ${_en ? 'day(s)' : 'दिन'}' : ''}',
              '${l['request_no'] ?? ''}${l['decided_by'] != null ? ' · ${_en ? 'approved by' : 'मंज़ूर किया'} ${l['decided_by']}' : ''}',
              _en ? 'Enjoy your time off 🙏' : 'छुट्टी का आनंद लें 🙏'], button: _en ? 'Thank you 🙏' : 'धन्यवाद 🙏')
          : _card(c, colors: const [Color(0xFF475569), Color(0xFF1E293B)], emoji: 'ℹ️', title: _en ? 'Leave request not approved' : 'छुट्टी का आवेदन मंज़ूर नहीं हुआ', lines: [
              '$what · ${_when(l)}', '${l['request_no'] ?? ''}',
              if ((l['decision_comment'] ?? '').toString().isNotEmpty) '${_en ? 'Reason' : 'कारण'}: ${l['decision_comment']}',
              _en ? 'Please talk to your manager or apply for other dates.' : 'कृपया अपने मैनेजर से बात करें या दूसरी तारीख के लिए आवेदन करें।'], button: 'OK'));
      }
      for (final x in co) {
        if (!context.mounted) return;
        final ok = x['status'] == 'approved';
        await showDialog(context: context, builder: (c) => _card(c, colors: ok ? const [Color(0xFF7C3AED), Color(0xFF4C1D95)] : const [Color(0xFF475569), Color(0xFF1E293B)], emoji: ok ? '🎉 🗓️' : 'ℹ️',
          title: ok ? (_en ? 'Comp-off approved!' : 'कॉम्प-ऑफ मंज़ूर!') : (_en ? 'Comp-off not approved' : 'कॉम्प-ऑफ मंज़ूर नहीं'),
          lines: ['${_en ? 'For work on' : 'काम का दिन'} ${dmy(x['work_date'])} · ${fmtN(x['days'])} ${_en ? 'day' : 'दिन'}', if (ok && x['expires_on'] != null) '${_en ? 'Use it before' : 'इस तारीख से पहले लें'} ${dmy(x['expires_on'])}', if (!ok && x['decision_comment'] != null) '${x['decision_comment']}'], button: 'OK'));
      }
      await Api.I.post('/me/leave/updates/seen', {'leave_ids': [for (final l in leave) l['id']], 'comp_off_ids': [for (final x in co) x['id']]});
    } catch (_) {} finally { _busy = false; }
  }

  static Widget _card(BuildContext c, {required List<Color> colors, required String emoji, required String title, required List<String> lines, required String button}) =>
    Dialog(clipBehavior: Clip.antiAlias, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)), child: Container(
      decoration: BoxDecoration(gradient: LinearGradient(colors: colors, begin: Alignment.topLeft, end: Alignment.bottomRight)), padding: const EdgeInsets.fromLTRB(22, 26, 22, 18),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Text(emoji, style: const TextStyle(fontSize: 44)), const SizedBox(height: 8),
        Text(title, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800, height: 1.25)), const SizedBox(height: 10),
        for (final t in lines.where((t) => t.trim().isNotEmpty)) Padding(padding: const EdgeInsets.only(bottom: 4), child: Text(t, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 14.5, height: 1.35))),
        const SizedBox(height: 14), FilledButton(style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: colors.last), onPressed: () => Navigator.pop(c), child: Text(button))])));
}
