export interface DailyQuote {
  text: string;
  author?: string;
}

/**
 * Curated daily reflections designed to brighten the day for engineers,
 * responders, and corporate teammates with warmth, gentle humor, and zero pressure.
 * Prime count (127) paired with a coprime stride cycles >4 months without repeats.
 */
export const DAILY_QUOTES: readonly DailyQuote[] = [
  {
    text: 'Even the proudest ship started as a sketch; today’s small progress quietly builds tomorrow.',
  },
  {
    text: 'You have power over your mind—not outside events. Realize this, and you will find strength.',
    author: 'Marcus Aurelius',
  },
  { text: 'The best way out is always through.', author: 'Robert Frost' },
  { text: 'Start where you are. Use what you have. Do what you can.', author: 'Arthur Ashe' },
  { text: 'Heavy days feel much lighter when you take a breather and lean on your team.' },
  {
    text: 'Deep breath. You have figured out tricky days before, and you will find your footing today too.',
  },
  { text: 'Well done is better than well said.', author: 'Benjamin Franklin' },
  {
    text: 'Courage doesn’t always roar. Sometimes it is the quiet voice saying I will try again tomorrow.',
    author: 'Mary Anne Radmacher',
  },
  { text: 'What we do today matters—even the clean fix nobody else sees.' },
  {
    text: 'Success is the sum of small efforts, repeated day in and day out.',
    author: 'Robert Collier',
  },
  { text: 'Rest is not a reward you earn only after exhaustion; it is part of doing good work.' },
  { text: 'Celebrate the small wins today—they quietly add up to a pretty wonderful week.' },
  { text: 'Calmness is the cradle of power.', author: 'Josiah Gilbert Holland' },
  { text: 'You don’t have to solve the whole quarter before lunch. One clear step is plenty.' },
  {
    text: 'Be patient toward all that is unsolved in your heart and try to love the questions themselves.',
    author: 'Rainer Maria Rilke',
  },
  {
    text: 'Progress, not perfection. Leave the codebase and your mind a little lighter than you found them.',
  },
  { text: 'Act as if what you do makes a difference. It does.', author: 'William James' },
  { text: 'Nothing can dim the light that shines from within.', author: 'Maya Angelou' },
  { text: 'A single thoughtful message can rescue someone’s entire afternoon.' },
  { text: 'Every weird bug we untangle today leaves the whole team wiser next month.' },
  { text: 'Wherever you go, go with all your heart.', author: 'Confucius' },
  { text: 'It always seems impossible until it’s done.', author: 'Nelson Mandela' },
  { text: 'Drink some water, unclench your jaw, and drop your shoulders. You’re doing fine.' },
  {
    text: 'We are what we repeatedly do. Excellence, then, is not an act, but a habit.',
    author: 'Will Durant',
  },
  {
    text: 'Kindness in words creates confidence. Kindness in thinking creates profoundness.',
    author: 'Lao Tzu',
  },
  { text: 'Clear boundaries protect your best energy for the work and people you care about.' },
  {
    text: 'Happiness is not something ready-made. It comes from your own actions.',
    author: 'Dalai Lama',
  },
  {
    text: 'Keep your face always toward the sunshine—and shadows will fall behind you.',
    author: 'Walt Whitman',
  },
  {
    text: 'Never confuse urgency with importance; most fires look smaller after five steady breaths.',
  },
  {
    text: 'Everything you’ve ever wanted is sitting on the other side of fear.',
    author: 'George Addair',
  },
  { text: 'The secret of getting ahead is getting started.', author: 'Mark Twain' },
  { text: 'Behind every smooth system is someone who cared enough to fix an annoying edge case.' },
  {
    text: 'What lies behind us and what lies before us are tiny matters compared to what lies within us.',
    author: 'Ralph Waldo Emerson',
  },
  { text: 'Curiosity turns even a quiet Tuesday into a genuinely interesting day.' },
  { text: 'Done for today is a real milestone. Step away guilt-free when your shift ends.' },
  { text: 'If you get tired, learn to rest gently—your best ideas come back after a real break.' },
  { text: 'Believe you can and you’re halfway there.', author: 'Theodore Roosevelt' },
  { text: 'A warm note or a quick helping hand can brighten somebody’s whole workday.' },
  {
    text: 'You are allowed to be both a masterpiece and a work in progress at the same time.',
    author: 'Sophia Bush',
  },
  { text: 'Asking for help early is a sign of thoughtful teamwork, never weakness.' },
  {
    text: 'Every expert was once staring at an unfamiliar error, figuring it out one step at a time.',
  },
  { text: 'Give today the focus it comfortably deserves, and save energy for life after work.' },
  { text: 'Leave a helpful note for tomorrow-you; future-you always appreciates the kindness.' },
  { text: 'Every hard bug you untangle makes the whole team sleep better tonight.' },
  {
    text: 'Notice one small delightful thing today, even if it is just a peaceful five-minute break.',
  },
  { text: 'Smooth seas do not make skillful sailors.', author: 'African Proverb' },
  {
    text: 'Don’t judge each day by the harvest you reap but by the seeds that you plant.',
    author: 'Robert Louis Stevenson',
  },
  { text: 'A bad hour does not erase a week of solid craft.' },
  {
    text: 'Steady, gentle progress still gets you there—and taking breaks counts as pacing wisely.',
  },
  { text: 'Try to be a rainbow in someone’s cloud.', author: 'Maya Angelou' },
  { text: 'Focus on the next right action; clarity follows motion.' },
  { text: 'Patience and steady practice quietly build the calm confidence people look up to.' },
  { text: 'Take pride in how far you’ve come, and have faith in how far you can go.' },
  { text: 'Light tomorrow with today.', author: 'Elizabeth Barrett Browning' },
  { text: 'You are more than your inbox, your calendar, or your sprint board.' },
  {
    text: 'A smooth team doesn’t happen by accident—thank you for being someone others can count on.',
  },
  { text: 'We rise by lifting others.', author: 'Robert Ingersoll' },
  {
    text: 'When we strive to become better than we are, everything around us becomes better too.',
    author: 'Paulo Coelho',
  },
  { text: 'Steady hands build reliable systems—and calm minds keep steady hands.' },
  {
    text: 'Look closely at the present you are constructing: it should look like the future you are dreaming.',
    author: 'Alice Walker',
  },
  { text: 'Aim for clarity and kindness today; you never need perfection to do meaningful work.' },
  { text: 'Even the longest week ends on Friday. Pace yourself like a marathon, not a sprint.' },
  { text: 'Hope something delightfully small makes you smile unexpectedly at your screen today.' },
  {
    text: 'You are braver than you believe, stronger than you seem, and smarter than you think.',
    author: 'A. A. Milne',
  },
  { text: 'One calm person in the incident channel brings everyone else’s heart rate down.' },
  { text: 'Simplicity is the ultimate sophistication.', author: 'Leonardo da Vinci' },
  { text: 'Small daily improvements over time lead to stunning results.', author: 'Robin Sharma' },
  { text: 'Be gentle with yourself today; everyone else is also figuring things out on the fly.' },
  { text: 'Do one thing every day that makes your future self say thank you.' },
  { text: 'Even ordinary mornings turn brighter quickly after a good laugh with a teammate.' },
  { text: 'You don’t need all the answers in the first five minutes—just good questions.' },
  { text: 'Gratitude turns what we have into enough.', author: 'Anonymous' },
  { text: 'Quiet kindness and thoughtful craft go much further than loud hustle ever could.' },
  {
    text: 'You don’t have to love every task on your list to take pride in helping people on the other side.',
  },
  { text: 'Every meeting that could have been an email is a reminder to protect deep-focus time.' },
  { text: 'Small acts of everyday reliability build deep trust across a whole organization.' },
  {
    text: 'Protect five quiet minutes between tasks; your brain does its best synthesis in the gaps.',
  },
  {
    text: 'Knowing who you are helping on the other side of the screen makes careful work rewarding.',
  },
  {
    text: 'If you cannot do great things, do small things in a great way.',
    author: 'Napoleon Hill',
  },
  { text: 'Someone on your team today quietly appreciates how patient and clear you are.' },
  { text: 'Fall seven times, stand up eight.', author: 'Japanese Proverb' },
  { text: 'A quiet pause can turn a hectic morning back into a wonderfully manageable afternoon.' },
  { text: 'Better to light a candle than curse the darkness.', author: 'Eleanor Roosevelt' },
  { text: 'When pressure rises, shorten your horizon to the next ten minutes.' },
  { text: 'Every tough bug you solve today becomes tomorrow’s effortless calm intuition.' },
  {
    text: 'A river cuts through rock not because of its power, but because of its persistence.',
    author: 'Jim Watkins',
  },
  {
    text: 'Say thank you specifically today—it costs two seconds and fuels somebody’s whole week.',
  },
  {
    text: 'There is quiet joy in the moment a stubborn problem clicks and everything turns green.',
  },
  { text: 'Your thoughtful work compounds quietly, even when the only applause is a calm graph.' },
  { text: 'The obstacle in the path becomes the path.', author: 'Zen Proverb' },
  { text: 'Offering yourself the same warmth you give a teammate transforms an entire workday.' },
  { text: 'Give yourself credit for every subtle bug you prevented before it ever paged anyone.' },
  { text: 'An investment in knowledge pays the best interest.', author: 'Benjamin Franklin' },
  { text: 'Step outside for two minutes of daylight today; screens look clearer after sky.' },
  {
    text: 'Great things are done by a series of small things brought together.',
    author: 'Vincent Van Gogh',
  },
  { text: 'Alone we can do so little; together we can do so much.', author: 'Helen Keller' },
  { text: 'Remember why you started, and give yourself grace for how hard today felt.' },
  {
    text: 'Quality is never an accident; it is always the result of intelligent effort.',
    author: 'John Ruskin',
  },
  { text: 'Your worth as a human has zero correlation with your sprint velocity.' },
  {
    text: 'The most damaging phrase in the language is “We’ve always done it this way.”',
    author: 'Grace Hopper',
  },
  { text: 'Celebrate every small release, every green build, and every quiet Friday.' },
  { text: 'A fresh drink, a quick walk, and a kind reset solve half of work’s trickiest puzzles.' },
  { text: 'Keep learning gently; nobody stays a master without staying a student.' },
  {
    text: 'Every morning brings fresh light, a warm mug of your favorite drink, and a fresh start.',
  },
  { text: 'Go confidently in the direction of your dreams.', author: 'Henry David Thoreau' },
  { text: 'Let go of the rollout you couldn’t predict; carry only the lesson forward.' },
  { text: 'Tiny thoughtful details in your work quietly tell your teammates that they matter.' },
  {
    text: 'People will forget what you said, but people will never forget how you made them feel.',
    author: 'Maya Angelou',
  },
  { text: 'If plan A misses, the alphabet still has twenty-five friendly letters left.' },
  { text: 'Knowledge speaks, but wisdom listens.', author: 'Jimi Hendrix' },
  { text: 'Even automated teams run on human trust. Yours makes a real difference here.' },
  {
    text: 'Take a real lunch break today—your code and inbox will wait patiently right where you left them.',
  },
  { text: 'Kindness is the one workplace shortcut that actually speeds everything up.' },
  { text: 'Tomorrow needs you rested, not burned out. Log off cleanly when work is done.' },
  {
    text: 'Take pride in quiet craftsmanship—good architecture endures long after the sprint ends.',
  },
  { text: 'Real teammates make heavy work feel half the weight. Reach out if you need a hand.' },
  { text: 'May today surprise you with an easy fix and a lighter calendar than you expected.' },
  { text: 'No storm lasts forever; clear telemetry always follows if you keep looking.' },
  { text: 'Be the teammate you wished you had on your very first week.' },
  { text: 'A joyful heart and a sharp mind travel farthest together.' },
  { text: 'Every solved puzzle teaches your intuition a new pattern for next time.' },
  { text: 'Pause, stretch your wrists, look twenty feet away for twenty seconds, then carry on.' },
  { text: 'Good systems give people peace of mind; today your work buys someone else peace.' },
  { text: 'Make room for small moments of pride—today’s honest effort counts.' },
  { text: 'Keep your curiosity warm and your kindness louder than your stress.' },
  { text: 'You’ve handled harder days than today with far fewer tools. Trust yourself.' },
  { text: 'May today bring one clean deploy, one kind laugh, and an on-time sign-off.' },
];

/** Return YYYY-MM-DD in the user's preferred timezone (falling back cleanly to local calendar date). */
export function localDayKey(now = Date.now(), timeZone?: string | null): string {
  const date = new Date(now);
  if (timeZone) {
    try {
      const formatted = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date);
      if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
    } catch {
      // Invalid or unsupported timeZone falls through to local clock.
    }
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns the timestamp of the next local midnight in `timeZone` (or browser local time)
 * so open tabs roll cleanly into tomorrow's quote even with no on-call shift boundaries.
 */
export function nextLocalMidnightAt(now = Date.now(), timeZone?: string | null): number {
  if (timeZone) {
    try {
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      const today = fmt.format(new Date(now));
      let lo = Math.floor(now / 1000) + 1;
      let hi = Math.floor(now / 1000) + 27 * 3600;
      if (fmt.format(new Date(hi * 1000)) !== today) {
        while (lo < hi) {
          const mid = Math.floor((lo + hi) / 2);
          if (fmt.format(new Date(mid * 1000)) === today) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
        return lo * 1000;
      }
    } catch {
      // Fall back to local calendar midnight when timeZone is unsupported.
    }
  }
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
}

function hashSeed(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Picks a deterministic uplifting quote for `accountKey` on `dayKey`.
 * Coprime stride (37) over 127 quotes guarantees zero repeats across 127 consecutive days per account.
 */
export function pickDailyQuote(accountKey: string, dayKey: string): DailyQuote {
  const [y = 1970, m = 1, d = 1] = dayKey.split('-').map(Number);
  const dayIndex = Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
  const count = DAILY_QUOTES.length;
  const seed = hashSeed(accountKey || 'default') % count;
  const idx = (((seed + dayIndex * 37) % count) + count) % count;
  // Bounded modulo index over static non-empty DAILY_QUOTES tuple.
  // eslint-disable-next-line security/detect-object-injection
  return DAILY_QUOTES[idx]!;
}

export function formatQuoteLine(quote: DailyQuote): string {
  return quote.author ? `“${quote.text}” — ${quote.author}` : `“${quote.text}”`;
}
