import { useEffect, useState } from 'react';
import { calendarDay } from '@/lib/domain/inbox-groups.ts';

// Wake at local midnight, including DST changes. Recheck the time zone
// periodically so moving the system clock does not require a page reload.
export function useCalendarDay() {
  const [today, setToday] = useState(() => calendarDay(new Date()));
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    function check() {
      const now = new Date();
      setToday(calendarDay(now));
      const next = new Date(now);
      next.setHours(24, 0, 0, 0);
      timeout = setTimeout(check, Math.max(1, Math.min(60_000, +next - +now)));
    }
    check();
    return () => clearTimeout(timeout);
  }, []);
  return today;
}
