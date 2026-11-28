import 'package:flutter_test/flutter_test.dart';
import 'package:sdi_workforce/core/format.dart';

void main() {
  test('rupees in Indian grouping', () {
    expect(inr(150000), '₹1,50,000');
    expect(inr(2483.87), '₹2,483.87');
    expect(inr(null), '—');
  });
  test('leave duration text matches the admin web', () {
    expect(durationText({'duration_type': 'half_day', 'half_day_session': 'second_half'}), 'Half day (2nd half)');
    expect(durationText({'duration_type': 'custom_time', 'start_time': '09:00:00', 'end_time': '11:00:00', 'total_minutes': 120}), '09:00–11:00 (2.0 h)');
    expect(durationText({'duration_type': 'multi_day', 'total_days': '2.00'}), '2 days');
    expect(durationText({'duration_type': 'full_day', 'total_days': 1}), '1 day');
  });
  test('hours, statuses, theme colours', () {
    expect(hm(450), '7h 30m');
    expect(statusLabel('weekly_off'), 'Weekly off');
    expect(hexColor('#E06C37'), 0xFFE06C37);
    expect(hexColor('red'), isNull);
  });
}
