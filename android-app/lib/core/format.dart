import 'package:intl/intl.dart';

/// Pure helpers (unit-tested in test/format_test.dart).
final _inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);
final _inr2 = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 2);

String inr(Object? v) {
  if (v == null) return '—';
  final n = v is num ? v : num.tryParse(v.toString());
  if (n == null) return '—';
  return n == n.roundToDouble() ? _inr.format(n) : _inr2.format(n);
}

/// 'YYYY-MM-DD' → '28 Nov 2026'
String fmtDate(Object? v) {
  if (v == null) return '—';
  final d = DateTime.tryParse(v.toString());
  return d == null ? v.toString() : DateFormat('d MMM yyyy').format(d);
}

/// ISO time → local '3:45 pm' (the phone is expected to be on Indian time)
String fmtTime(Object? v) {
  if (v == null) return '—';
  final d = DateTime.tryParse(v.toString());
  return d == null ? '—' : DateFormat('h:mm a').format(d.toLocal()).toLowerCase();
}

String hm(num minutes) {
  final m = minutes.round();
  return '${m ~/ 60}h ${(m % 60).toString().padLeft(2, '0')}m';
}

String ymd(DateTime d) => DateFormat('yyyy-MM-dd').format(d);
String ym(DateTime d) => DateFormat('yyyy-MM').format(d);

/// Leave duration text (same wording as the admin web)
String durationText(Map r) {
  final type = r['duration_type'];
  if (type == 'half_day') return 'Half day (${r['half_day_session'] == 'first_half' ? '1st' : '2nd'} half)';
  if (type == 'hourly' || type == 'custom_time') {
    final mins = num.tryParse('${r['total_minutes'] ?? 0}') ?? 0;
    return '${'${r['start_time']}'.padRight(5).substring(0, 5)}–${'${r['end_time']}'.padRight(5).substring(0, 5)} (${(mins / 60).toStringAsFixed(1)} h)';
  }
  final days = num.tryParse('${r['total_days'] ?? 0}') ?? 0;
  final d = days == days.roundToDouble() ? days.toInt().toString() : days.toString();
  return '$d day${days == 1 ? '' : 's'}';
}

/// Day status → label shown in the calendar
const statusLabels = {
  'present': 'Present', 'late': 'Late', 'half_day': 'Half day', 'short_hours': 'Short hours', 'absent': 'Absent', 'leave': 'Leave',
  'unpaid_leave': 'Unpaid leave', 'holiday': 'Holiday', 'weekly_off': 'Weekly off', 'holiday_duty': 'Holiday duty', 'working': 'Working',
  'not_marked': 'Not marked', 'missed_punch': 'Missed punch', 'leave_pending': 'Leave pending', 'correction_pending': 'Correction pending',
  'upcoming': '', 'not_joined': '', 'wfh': 'Work from home',
};
String statusLabel(String? s) => statusLabels[s] ?? (s ?? '').replaceAll('_', ' ');

/// Parses '#RRGGBB' into an ARGB int (for the published theme); null if invalid.
int? hexColor(Object? v) {
  final s = v?.toString() ?? '';
  if (!RegExp(r'^#[0-9a-fA-F]{6}$').hasMatch(s)) return null;
  return 0xFF000000 | int.parse(s.substring(1), radix: 16);
}
