const cache = new Map<string, { rate: number; fetchedAt: number }>();

export async function GET(request: Request) {
  const quote = new URL(request.url).searchParams.get('quote')?.toUpperCase() ?? '';
  if (!/^[A-Z]{3}$/.test(quote)) return Response.json({ error: 'Invalid currency' }, { status: 400 });
  if (quote === 'INR') return Response.json({ base: 'INR', quote, rate: 1 });
  const previous = cache.get(quote);
  if (previous && Date.now() - previous.fetchedAt < 12 * 60 * 60 * 1000) return Response.json({ base: 'INR', quote, rate: previous.rate });
  try {
    const response = await fetch(`https://api.frankfurter.dev/v2/rate/inr/${quote.toLowerCase()}`, { next: { revalidate: 43200 } });
    let rate: number | undefined;
    let date: string | undefined;
    if (response.ok) {
      const data = await response.json() as { rate?: number; date?: string };
      rate = data.rate;
      date = data.date;
    }
    // AED may not be covered by every Frankfurter provider; use its published
    // INR quote set as a fallback for currencies outside the primary feed.
    if (typeof rate !== 'number') {
      const fallbackResponse = await fetch('https://open.er-api.com/v6/latest/INR', { next: { revalidate: 43200 } });
      if (fallbackResponse.ok) {
        const fallback = await fallbackResponse.json() as { rates?: Record<string, number>; time_last_update_utc?: string };
        rate = fallback.rates?.[quote];
        date = fallback.time_last_update_utc;
      }
    }
    if (typeof rate !== 'number' || !Number.isFinite(rate)) throw new Error('Rate unavailable');
    cache.set(quote, { rate, fetchedAt: Date.now() });
    return Response.json({ base: 'INR', quote, rate, date });
  } catch {
    if (previous) return Response.json({ base: 'INR', quote, rate: previous.rate, stale: true });
    return Response.json({ error: 'Exchange rates are temporarily unavailable' }, { status: 503 });
  }
}
