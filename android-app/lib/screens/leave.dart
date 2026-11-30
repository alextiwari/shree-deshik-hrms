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
    final bal = List.from(await Api.I.get('/me/leave/balances')); if (!c.mounted) return;
    String rk = kind == 'emergency' ? 'full_day' : kind; bool emergency = kind == 'emergency'; int? type; DateTime from = DateTime.now(), to = DateTime.now(); String? session; double? hours; File? file; bool busy = false; final reason = TextEditingController();
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) {
      final perm = ['hourly', 'late_arrival', 'early_departure', 'short_break'].contains(rk);
      final sel = bal.cast<Map?>().firstWhere((b) => b?['leave_type_id'] == type, orElse: () => null);
      final notice = DateTime(from.year, from.month, from.day).difference(DateTime(DateTime.now().year, DateTime.now().month, DateTime.now().day)).inDays;
      final needNotice = sel != null && n(sel['min_notice_days']) > 0 && notice < n(sel['min_notice_days']);
      return Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(L.t('New request'), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
        Wrap(spacing: 6, children: [for (final e in applyKinds) ChoiceChip(label: Text(L.t(kinds[e]!)), selected: rk == e, onSelected: (_) => set(() => rk = e))]),
        if (!perm && rk != 'wfh') DropdownButtonFormField<int>(value: type, isExpanded: true, decoration: InputDecoration(labelText: L.t('Leave type')), items: [
          for (final b in bal.where((b) => b['code'] != 'PERM' && (rk != 'half_day' || b['allow_half_day'] == true)))
            DropdownMenuItem(value: b['leave_type_id'] as int, child: Text('${b['name']}${b['is_paid'] == true ? '' : ' (unpaid)'}${b['deducts_balance'] == true ? ' · ${fmtN(b['usable'] ?? b['available'])} left' : ''}', overflow: TextOverflow.ellipsis))], onChanged: (v) => set(() => type = v)),
        ListTile(contentPadding: EdgeInsets.zero, title: Text('${L.t('Date')}: ${dmy(ymd(from))}${rk == 'full_day' || rk == 'wfh' ? ' → ${dmy(ymd(to))}' : ''}'), trailing: const Icon(Icons.date_range), onTap: () async {
          if (rk == 'full_day' || rk == 'wfh') { final r = await showDateRangePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 30)), lastDate: DateTime.now().add(const Duration(days: 365))); if (r != null) set(() { from = r.start; to = r.end; }); }
          else { final d = await showDatePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 30)), lastDate: DateTime.now().add(const Duration(days: 365)), initialDate: from); if (d != null) set(() => from = to = d); } }),
        if (rk == 'half_day') Wrap(spacing: 6, children: [for (final s in const [('first_half', 'First half (before lunch)'), ('second_half', 'Second half (after lunch)')]) ChoiceChip(label: Text(L.t(s.$2)), selected: session == s.$1, onSelected: (v) => set(() => session = v ? s.$1 : null))]),
        if (perm) Wrap(spacing: 6, children: [for (final h in [1.0, 2.0, 3.0]) ChoiceChip(label: Text('${h.toInt()} h'), selected: hours == h, onSelected: (_) => set(() => hours = h)), SizedBox(width: 110, child: TextField(keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Custom h', isDense: true), onChanged: (v) => hours = double.tryParse(v)))]),
        if (sel != null && sel['allow_emergency'] == true && n(sel['min_notice_days']) > 0) SwitchListTile(contentPadding: EdgeInsets.zero, value: emergency, onChanged: (v) => set(() => emergency = v), title: Text(L.t('Emergency')), subtitle: Text(L.t('I have informed my reporting manager'), style: const TextStyle(fontSize: 12))),
        if (needNotice && !emergency) Text('${sel?['name']}: ${L.t('apply at least')} ${fmtN(sel?['min_notice_days'])} ${L.t('day(s) in advance')}', style: const TextStyle(color: Colors.orange, fontSize: 12.5)),
        if (rk == 'wfh') Text(L.t('WFH needs approval first. Then punch in with WFH and submit the daily work report.'), style: const TextStyle(fontSize: 12.5)),
        const SizedBox(height: 8), TextField(controller: reason, decoration: InputDecoration(labelText: L.t('Reason'), suffixIcon: MicButton(controller: reason)), maxLines: 2),
        TextButton.icon(onPressed: () async { final r = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png']); if (r?.files.single.path != null) set(() => file = File(r!.files.single.path!)); }, icon: const Icon(Icons.attach_file), label: Text(file == null ? L.t('Attach document / medical certificate') : file!.path.split('/').last)),
        FilledButton(onPressed: busy ? null : () async {
          if (rk == 'half_day' && session == null) { toast(c, L.t('Choose first half or second half'), error: true); return; }
          set(() => busy = true);
          try {
            String? att; if (file != null) att = (await Api.I.upload('/me/files?purpose=document', file!))['id'];
            final r = await Api.I.post('/me/leave', {'request_kind': rk, 'leave_type_id': rk == 'wfh' || perm ? null : type, 'from_date': ymd(from), 'to_date': ymd(to), 'half_day_session': session, 'hours': perm ? hours : null, 'reason': reason.text, 'attachment_file_id': att, 'is_emergency': emergency ? true : null}..removeWhere((k, v) => v == null));
            if (c.mounted) { Navigator.pop(c); toast(c, '${r['request_no'] ?? ''} · ${r['workflow']?['pending_approvers'] ?? 0} approver(s) notified'); } setState(() => k++);
          } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); set(() => busy = false); } }, child: Text(L.t('Submit request'))),
        const SizedBox(height: 6), Text(L.t('Leave is not approved until authorized. Holidays and weekly offs are not counted.'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 11.5)),
      ])));
    }));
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
