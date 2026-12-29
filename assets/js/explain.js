// MarketMind AI — "Strategies in simple words": every library strategy explained without jargon, with a small
// picture of the pattern and its record in the full-market test (research-full branch, 4 Dec 2026: 4,502 NSE + BSE
// shares, ~10 years of daily prices, tradeable shares only, after 0.25% costs).
(function (root) {
  'use strict';

  // R = profit or loss in units of the amount risked. Shown as rupees on ₹1,000 risked per trade.
  // n trades · avg R · win share · earlier years (FY 17-18 to 22-23) · recent years (FY 23-24 on) · positive years of 10
  const TEST = {
    lib_s_golden_cross: [3862, 0.134, 0.455, 0.088, 0.170, 6], lib_s_high52: [26077, 0.095, 0.431, 0.075, 0.110, 4],
    lib_s_moving_momentum: [15105, 0.052, 0.410, 0.110, 0.008, 4], lib_s_supertrend_flip: [6377, 0.056, 0.444, 0.072, 0.043, 3],
    lib_s_zone_candle_short: [20317, 0.047, 0.322, 0.044, 0.049, 7], lib_s_macd_cross_below_zero: [14980, 0.032, 0.404, 0.109, -0.029, 5],
    lib_s_donchian20: [32324, 0.004, 0.397, -0.005, 0.011, 4], lib_s_adx_ema_pullback: [35284, 0.001, 0.337, -0.032, 0.031, 4],
    lib_s_three_soldiers: [834, 0.010, 0.392, -0.047, 0.043, 4], lib_s_zone_candle_long: [12682, -0.018, 0.321, 0.026, -0.049, 3],
    lib_s_rsi_divergence: [6057, -0.025, 0.382, 0.058, -0.082, 5], lib_s_ks_demand: [12204, -0.016, 0.256, -0.020, -0.013, 3],
    lib_s_bb_squeeze: [2579, -0.027, 0.332, 0.121, -0.156, 4], lib_s_bb_lower_bounce: [19197, -0.024, 0.523, -0.007, -0.038, 3],
    lib_s_rsi_bull_range: [31702, -0.031, 0.307, -0.070, 0.003, 3], lib_s_ks_supply: [12463, -0.040, 0.237, -0.006, -0.064, 5],
    lib_s_rsi2: [69662, -0.045, 0.568, -0.070, -0.022, 2], lib_s_inside_bar: [42086, -0.061, 0.372, -0.041, -0.079, 3],
    lib_s_nr7: [43946, -0.074, 0.371, -0.071, -0.076, 2], lib_s_morning_star_demand: [2470, -0.090, 0.362, -0.079, -0.098, 3],
    lib_s_engulfing_support: [10001, -0.127, 0.459, -0.086, -0.156, 1], lib_s_sd_flip: [46731, -0.120, 0.348, -0.148, -0.097, 1],
    lib_s_breakdown20: [18004, -0.161, 0.329, -0.075, -0.224, 2], lib_s_ma50_pullback: [11117, -0.164, 0.265, -0.115, -0.201, 2],
    __verdict: [52713, 0.028, 0.394, 0.034, 0.023, 4],
  };

  const TYPES = { trend: 'Follow the trend', dip: 'Buy the dip', breakout: 'Breakout', zone: 'Demand / supply zone', reversal: 'Turn-around', short: 'Short (sell first)' };

  // id: [type, picture, in simple words, buys when [...], gets out, watch out]
  const S = {
    lib_s_golden_cross: ['trend', 'cross', 'The 50-day average price climbs above the 200-day average. In plain words: the stock\'s long-term direction has just turned up, and you join early in a new uptrend.',
      ['The 50-day average crosses above the 200-day average', 'Volume is healthy, so real buyers are behind it', 'Best bought on a small dip after the cross, not after a big jump'],
      'Stop: a close below the 50-day average. Target: none fixed; you ride the trend and move the stop up with the 50-day average.',
      'Sideways markets, where the two averages keep crossing back and forth and give false starts.'],
    lib_s_high52: ['trend', 'high', 'Strong stocks tend to stay strong. It buys a share trading close to its highest price of the last 12 months, while its long-term averages are rising.',
      ['Price is within a few percent of its 52-week high', 'The 50-day and 200-day averages are both rising', 'The stock is doing better than most shares'],
      'Stop: about 2 days of normal movement (2× ATR) below the entry, or under the last swing low. Target: 2× the risk, then trail with the 50-day average.',
      'Market-wide falls: leaders can drop fast when the whole market turns down.'],
    lib_s_moving_momentum: ['dip', 'dip', 'The long-term trend is up, the stock has had a short dip, and its short-term push (momentum) is turning back up. You buy the end of the dip.',
      ['20-day average is above the 150-day (trend up)', 'A momentum gauge (stochastic) dipped very low', 'Then the MACD bars turn positive again'],
      'Stop: below the low of the dip. Target: the next resistance, or keep riding while the 20-day stays above the 150-day.',
      'When the 20-day average falls below the 150-day, the trend has turned and the buy signals stop counting.'],
    lib_s_supertrend_flip: ['trend', 'cross', 'The Supertrend line is a moving stop that sits under price in an uptrend and over it in a downtrend. When it flips from above to below, a new uptrend may be starting.',
      ['The Supertrend (10, 3) flips to "up"', 'Trend strength (ADX) is above 20, so it is a real trend', 'Price is above its long-term average'],
      'Stop: the Supertrend line itself. Target: 2× the risk, then trail with the Supertrend line.',
      'Choppy, sideways markets, where it flips up and down often.'],
    lib_s_zone_candle_short: ['short', 'zoneShort', 'Price rises into a "sell zone", an area where big sellers came in before, and a candle shows sellers pushing it back down. It is a sell, or simply a sign not to buy here.',
      ['Price is inside a supply (sell) zone', 'A shooting-star or bearish engulfing candle forms there', 'The bigger trend is down'],
      'Stop: just above the zone. Target: the nearest demand zone, at least 2× the risk.',
      'In India, cash-market shorts must close the same day. Use futures, or read it as "book profit / don\'t buy here".'],
    lib_s_macd_cross_below_zero: ['reversal', 'cross', 'After a fall, the MACD momentum line turns up through its signal line while still below zero: an early sign the fall may be ending.',
      ['MACD crosses above its signal line', 'Both are still below zero (so the stock has been falling)', 'You get in early, before the trend has clearly turned'],
      'Stop: below the 10-day low. Target: the next resistance or 2× the risk.',
      'Strong downtrends, where it fires again and again on small bounces that fail.'],
    lib_s_donchian20: ['breakout', 'breakout', 'The famous "Turtle" rule: buy when price closes above its highest level of the last 20 days, in a long-term uptrend. New highs often lead to more highs.',
      ['Close above the highest high of the last 20 days', 'Long-term trend up (above the 200-day average)', 'Volume is rising'],
      'Stop: the 10-day low, or 2× ATR, whichever is closer. Target: 2× the risk, then trail with the 10-day low.',
      'Flat markets (ADX under 20): most breakouts there fail and fall back.'],
    lib_s_adx_ema_pullback: ['dip', 'dip', 'In a strong uptrend, price often dips back to its 20-day average and bounces. It buys that dip.',
      ['Trend strength (ADX) above 25, buyers leading (+DI above −DI)', 'Price has come back to the 20-day EMA', 'The trend is still intact'],
      'Stop: one ATR below the 20-day EMA. Target: the previous high, then trail with the 20-day EMA.',
      'When the dip keeps going: a strong trend can end, and the dip becomes a fall.'],
    lib_s_three_soldiers: ['reversal', 'soldiers', 'Three strong green days in a row push price back above its 50-day average, with good volume. Buyers have taken charge.',
      ['Three green candles, each closing higher, with small wicks', 'Price closes back above the 50-day average', 'Volume rises'],
      'Stop: below the middle of the first green candle, or 2× ATR. Target: the next resistance or 2× the risk.',
      'After three big up days the stock can be stretched; it often pauses or pulls back first.'],
    lib_s_zone_candle_long: ['zone', 'zone', 'Price falls into a "buy zone", an area where big buyers came in before. You wait for a candle that shows buyers again (a hammer or a bullish engulfing).',
      ['Price is inside a demand (buy) zone', 'A hammer or bullish engulfing candle forms there', 'The bigger trend is up'],
      'Stop: below the zone or the candle\'s low. Target: the nearest sell zone, at least 2× the risk.',
      'Zones that have already been tested several times, or a falling market.'],
    lib_s_rsi_divergence: ['reversal', 'diverge', 'Price makes a new low, but the RSI momentum gauge does not. Selling is getting weaker, and at a support level the fall may end.',
      ['Price makes a lower low, RSI makes a higher low', 'This happens at a support level', 'The latest candle closes above the one before'],
      'Stop: below the second low. Target: the nearest resistance.',
      'Strong downtrends can show weakening selling many times before they really turn.'],
    lib_s_ks_demand: ['zone', 'zone', 'MarketMind\'s own method: price comes back to a high-quality demand zone (where big buyers left a mark before) while the bigger trend is up. A waiting buy order sits at the top of the zone.',
      ['A fresh, high-scoring demand zone below price', 'Price returns to the top of the zone', 'Weekly and monthly trends are up'],
      'Stop: a little below the bottom of the zone. Target: the nearest sell zone; second target at 3× the risk.',
      'Zones tested 2+ times, a sideways or falling bigger trend, or a sell zone very close above.'],
    lib_s_bb_squeeze: ['breakout', 'squeeze', 'After a very quiet spell (the Bollinger Bands squeeze tight), price breaks out above the upper band on strong volume. Calm often comes before a big move.',
      ['Bollinger Bands are at their narrowest in months', 'Price closes above the upper band', 'Volume is strong'],
      'Stop: back inside the quiet range, below the middle band. Target: the height of the earlier range, or trail with the middle band.',
      'Fake breakouts that slip straight back inside the bands. Exit fast if that happens.'],
    lib_s_bb_lower_bounce: ['dip', 'band', 'In a long-term uptrend, price touches the lower Bollinger Band (unusually low for now) and turns back up. It buys that bounce.',
      ['Long-term trend is up', 'Price has touched the lower band', 'It closes above the previous day\'s high'],
      'Stop: a little below the recent low. Target: the middle band (20-day average).',
      'Falling markets, where the lower band keeps getting broken.'],
    lib_s_rsi_bull_range: ['dip', 'dip', 'In an uptrend the RSI momentum gauge usually stays above 40. When it dips to 40–50 and turns up, the dip is likely over.',
      ['Uptrend in place', 'RSI dips into the 40–50 band', 'RSI turns back up while price holds its trend'],
      'Stop: below the recent swing low. Target: the previous high, then trail.',
      'RSI breaking below 40: in a bull trend that is a warning the trend may be changing.'],
    lib_s_ks_supply: ['short', 'zoneShort', 'The mirror of the buy zone: price rises back into a high-quality supply zone (where big sellers acted before) while the bigger trend is down. A sell order waits at the bottom of the zone.',
      ['A fresh, high-scoring supply zone above price', 'Price rises into it', 'Weekly and monthly trends are down'],
      'Stop: a little above the zone. Target: the nearest buy zone; second at 3× the risk.',
      'A rising bigger trend. Also, cash shorts close the same day in India; use futures.'],
    lib_s_rsi2: ['dip', 'dip', 'Larry Connors\' short-term trick: in a long-term uptrend, after 1–3 days of sharp falling (2-day RSI very low), buy for a quick bounce.',
      ['Price above its 200-day average', '2-day RSI very low (under 10)', 'Usually bought near the close'],
      'Exit: when price closes above its 5-day average, often within a few days. Add your own stop, such as 2× ATR.',
      'Results days and big news (gaps down), or a stock that has just broken below its 200-day average.'],
    lib_s_inside_bar: ['breakout', 'inside', 'A small "pause" candle sits fully inside the previous day\'s range. In an uptrend, buy when price breaks above the pause.',
      ['Uptrend in place', 'Today\'s candle is inside yesterday\'s high and low', 'Price then moves above the inside candle\'s high'],
      'Stop: below the inside candle\'s low. Target: the next resistance or 2× the risk.',
      'It fires very often, and many breaks fail the same day.'],
    lib_s_nr7: ['breakout', 'inside', 'Toby Crabel\'s quiet-day rule: the narrowest day of the last 7 often comes before a bigger move. Buy when price breaks above that quiet day.',
      ['Today\'s range (high minus low) is the smallest of 7 days', 'Price then moves above that day\'s high', 'Long-term trend up helps'],
      'Stop: below the quiet day\'s low, or 2× ATR. Target: a quick exit on the first profitable close.',
      'The break can go either way: if price drops below the quiet day, the idea is wrong.'],
    lib_s_morning_star_demand: ['zone', 'star', 'A three-candle turn-up pattern (big red, small pause, big green) forms inside a buy zone after a fall.',
      ['Price fell into a demand (buy) zone', 'Three candles: big red, small one, big green', 'The green closes well into the red candle'],
      'Stop: below the lowest point of the pattern. Target: the nearest resistance or sell zone.',
      'A falling market, where turn-up patterns fail often.'],
    lib_s_engulfing_support: ['reversal', 'zone', 'A Varsity-style trade: after a fall, a big green candle completely covers the previous red one, right at a support level.',
      ['Price has been falling', 'A green candle swallows the previous red candle', 'It happens at a known support level'],
      'Stop: the lower low of the two candles. Target: the nearest resistance.',
      'One candle is weak evidence; in a downtrend it fails more often than it works.'],
    lib_s_sd_flip: ['breakout', 'retest', 'Price broke above an old ceiling in the last few weeks and has come back to test it from above. The old ceiling should now act as a floor.',
      ['A breakout above a range high in recent weeks', 'Price pulls back to that level', 'A green candle shows buyers there'],
      'Stop: half an ATR below the breakout level. Target: the next resistance or 2× the risk.',
      'A close back inside the old range means the breakout failed.'],
    lib_s_breakdown20: ['short', 'breakdown', 'The mirror of the Turtle breakout: sell when price closes below its lowest level of the last 20 days, in a long-term downtrend.',
      ['Close below the lowest low of the last 20 days', 'Long-term trend down', 'Volume is rising'],
      'Stop: the 10-day high, or 2× ATR. Target: 2× the risk, then trail with the 10-day high.',
      'Sharp short-covering bounces. Cash shorts must close the same day in India; use futures, or read it as "exit longs".'],
    lib_s_ma50_pullback: ['dip', 'dip', 'In an uptrend, price pulls back to its rising 50-day average and a green candle shows a bounce. It buys that bounce.',
      ['Price above a rising 50-day average', 'It dips to touch the 50-day average', 'A bullish candle forms there'],
      'Stop: a little below the 50-day average. Target: the next resistance or 2× the risk.',
      'Many stocks slice straight through the 50-day average; in the test this was the weakest of all.'],
  };


  // Our remark on each strategy, from the full-market test (₹ on ₹1,000 risked per trade). "Earlier" = FY 2017-18 to
  // 2022-23, "recent" = FY 2023-24 on. Pockets (a kind of share or market) were checked in both periods.
  const REMARK = {
    lib_s_golden_cross: 'The best of the 24, and better in recent years (+₹170) than earlier (+₹88). It works on large, mid and small shares alike (best on small: +₹240), in rising and falling markets. Still lost money in 4 of 10 years, mostly sideways ones, so keep the stop.',
    lib_s_high52: 'Steady rather than big: +₹90 to +₹110 on large, mid and small shares, and +₹75 earlier vs +₹110 recently. The most trades of any good strategy (26,000), so the result is reliable. Just below the bar for a full vote.',
    lib_s_supertrend_flip: 'A small, even gain everywhere (about +₹50 to +₹60 on every kind of share, in rising and falling markets), but a bit weaker recently (+₹43). Counts half.',
    lib_s_moving_momentum: 'Earlier it made +₹110 a trade; recently only +₹8, close to nothing. Large shares barely pay (+₹20). It counts half for now and is the first to drop if live results stay flat.',
    lib_s_zone_candle_short: 'The one hidden pocket that held up: on mid and small shares it made +₹74 earlier and +₹88 recently, while on large shares it lost (−₹80). It is not counted as a short (cash-market shorts must close the same day), but it is a useful "don\'t buy here / book profit" warning on mid and small shares.',
    lib_s_macd_cross_below_zero: 'Worked earlier (+₹109) but not recently (−₹29). When NIFTY was below its 200-day average it was very good before 2023 (+₹348) and then failed (−₹84). It has stopped working; shown only.',
    lib_s_donchian20: 'A plain 20-day breakout made about ₹0 over 32,000 trades. The stricter breakouts (near a 52-week high, or with the trend template) do better, so this one is shown only.',
    lib_s_adx_ema_pullback: 'This was "Proven" in the earlier 99-stock test (+₹140), but across the whole market it made about ₹1 a trade over 35,000 trades. The big-stock result came from survivors. On large and mid shares it was −₹11 earlier and +₹36 recently: not enough to count.',
    lib_s_three_soldiers: 'Too rare to judge: only 834 trades in 10 years. On small shares it made over +₹220 a trade in both periods, but from just 173 trades. Kept on watch for more data.',
    lib_s_zone_candle_long: 'Mid shares looked good earlier (+₹113) and then turned negative (−₹61). Overall −₹18. A reversal candle in a buy zone is not enough on its own.',
    lib_s_rsi_divergence: 'Worked in falling markets before 2023 (+₹360 a trade when NIFTY was below its 200-day average) but only broke even there recently (+₹1), and lost in rising markets. It was on Watch; now shown only.',
    lib_s_ks_demand: 'MarketMind\'s own zone method. It wins only 26 trades in 100 and breaks about even overall (−₹16); on mid and small shares it is close to zero in both periods. Zones are better used for where to enter and place the stop on a share a trend strategy has picked, not as a reason to buy.',
    lib_s_bb_squeeze: 'On small shares it was +₹190 earlier, then −₹123 recently: the edge reversed. Overall −₹27.',
    lib_s_bb_lower_bounce: 'Wins more than half its trades (52 in 100) yet loses money (−₹24): the wins are small and the losses big. It worked in falling markets earlier (+₹263) but not recently (−₹114).',
    lib_s_rsi_bull_range: 'Small losses in rising markets (−₹10) and big ones in falling markets (−₹140). Overall −₹31.',
    lib_s_ks_supply: 'On small shares it made +₹92 earlier but −₹31 recently; on large shares it lost badly (−₹160). Shorts in cash must close the same day, so shown only.',
    lib_s_rsi2: 'A famous US trick that wins 57 trades in 100 but loses overall (−₹45 over 69,000 trades): trades last only about 2 days, and Indian costs eat the small gains.',
    lib_s_inside_bar: 'Fires very often (42,000 trades) and most breakouts fail: −₹61, negative in 7 of 10 years.',
    lib_s_nr7: 'Like the inside bar: frequent and mostly false breakouts. −₹74, negative in 8 of 10 years.',
    lib_s_morning_star_demand: 'Rare (2,470 trades) and negative in both periods (−₹79 earlier, −₹98 recently), on every kind of share. Was on Watch; now shown only.',
    lib_s_engulfing_support: 'Negative in 9 of 10 years (−₹127). One candle is weak evidence: the stop is close, so ordinary noise hits it.',
    lib_s_sd_flip: 'Negative in 9 of 10 years (−₹120 over 47,000 trades). In Indian shares, retests of a breakout often fall back through the level.',
    lib_s_breakdown20: 'Loses even when the market is falling (−₹280 then): sharp short-covering bounces hit the stop. Overall −₹161. Better read as "exit any long position" than as a short.',
    lib_s_ma50_pullback: 'The weakest of all (−₹164), and worse in falling markets (−₹230). Many shares slice straight through the 50-day average instead of bouncing.',
  };
  const ROLE = id => { const t = root.Tiers ? Tiers.info(id) : null; const k = t ? t.tier : 'unproven';
    return k === 'proven' ? ['good', 'Counts fully in the app\'s Buy/Wait/Sell call'] : k === 'watch' ? ['weak', 'Counts half in the app\'s call'] : ['bad', 'Shown for information only, not counted in the app\'s call']; };

  // Other strategies tested on the whole market (28 Dec 2026): portfolio, sector, event and F&O strategies used by
  // professional traders. [name, what it does, result (10 years, after costs), remark, kind, what the app does]
  // kind: good = beat NIFTY in both the earlier and the recent years, weak = mixed, bad = didn't beat NIFTY.
  const OTHER = [
    ['Calm momentum (top 30)', 'Each month, the 30 strongest shares of the last 6 and 12 months, picked only among the steadier half of shares.', '17.7% a year (NIFTY 11.8%), worst fall −34%. FY17–23: 15.1%, FY24 on: 22.3%.', 'The steadiest result of all: it beat NIFTY in both periods with a smaller worst fall.', 'good', 'Paper portfolio on the Momentum top 30 page'],
    ['Momentum top 30', 'The same, from all shares, always invested.', '21.1% a year, worst fall −42.5%. FY17–23: 12.5%, FY24 on: 36.8%.', 'Highest return, but it only matched NIFTY until 2023, lost money three years in a row (FY18–FY20) and fell 34% in FY23.', 'weak', 'Paper portfolio on the Momentum top 30 page'],
    ['Momentum with safety switch', 'Momentum top 30, but in cash while NIFTY is below its 200-day average.', '17.9% a year, worst fall −39%. Recent worst fall only −15%.', 'Gives up some return for smaller falls in recent years; earlier it lagged NIFTY (8.0%).', 'weak', 'Paper portfolio on the Momentum top 30 page'],
    ['Low volatility', 'Each month, the 30 calmest shares.', '10.2% a year, worst fall −26.5%.', 'Smallest falls, but returns below NIFTY. Suits capital protection, not growth.', 'bad', 'Not used'],
    ['Closest to 52-week high', 'Each month, the 30 shares nearest their 52-week high.', '10.1% a year, worst fall −41%.', 'Below NIFTY and trades a lot. The 52-week-high signal works better as a single-share strategy (it counts half in the call).', 'bad', 'Not used'],
    ['Sector rotation', 'Each month, hold the 2–4 strongest NSE sectors (through sector ETFs).', 'Top 2: 15.8% a year, worst fall −45%. All 14 sectors held equally: 14.6%. NIFTY: 12.0%.', 'Barely better than holding all sectors with no trading, behind NIFTY before 2023, and most of the gain came from one year (FY24, the PSU rally).', 'bad', 'Not used'],
    ['Results-surprise drift', 'Buy after a big gap-up on 3× the usual volume (mostly results days) and hold 1–3 months.', 'About 0% against NIFTY (−0.9% after 1 month, +0.5% after 3 months).', 'No drift: the buying is done on the gap day itself.', 'bad', 'Not used'],
    ['Gap-down that closed weak', 'A 4%+ gap-down on 3× the usual volume that closes in the bottom half of the day.', 'Trailed NIFTY by about 2% over the next 1–3 months.', 'Held in both the earlier and the recent years, on large, mid and small shares alike: a reliable "avoid" sign.', 'good', 'Warning in Stock 360 (a Buy becomes Wait for 10 days)', 'Works, as a warning'],
    ['Accounting red flags', 'Four checks on the latest two annual reports: profit not turning into cash, Beneish M-score, Altman Z-score, debt up while cash flow is negative.', 'Flagged companies were about twice as likely to fall 40%+ in the next 12 months (3+ flags: 15% against 5% with none), in both FY24 and FY25. Average return: not clearly lower.', 'A crash-risk check, not a sell signal: a few flagged companies still shot up. Receivables and inventory growth were tested too and did not help. Only 2 years of reports could be tested.', 'good', 'Accounting check in Stock 360; holding health (2+ flags: Watch)', 'Works, as a risk check'],
    ['Pair trading (F&O)', 'Buy one share and sell a similar one when their usual gap widens; close when it returns.', '1.7% a year, worst fall −5%. Wins 57 trades in 100.', 'Safe but tiny: money sits idle most of the time and the wins are small. Below a fixed deposit.', 'bad', 'Not used'],
    ['Selling NIFTY strangles (F&O)', 'Each month, sell a call and a put 3–7% away from NIFTY and keep the premium if NIFTY stays between them.', 'Without a stop: −5% to −24% a year. 5% away with a stop at 2× premium: +6.6% a year (worst fall −35%).', 'Wins 7–9 months in 10, then one month like March 2020 wipes out years of gains. Even the best version earned less than simply holding NIFTY (11.3%).', 'bad', 'Not used'],
    ['Iron condor and straddle (F&O)', 'A strangle with protective wings bought further out; or selling the at-the-money call and put.', 'Lost money in every version tested (straddle with a stop: about 0%).', 'The wings cost more than they save; straddles are hit by every big move.', 'bad', 'Not used'],
  ];
  const OTHER_V = { good: 'Beat NIFTY in both periods', weak: 'Mixed', bad: 'Did not beat NIFTY' };

  const VERDICT = t => !t ? ['na', 'Not tested'] : t[1] >= 0.09 && t[4] > 0 ? ['good', 'Works a little'] : t[1] > 0.02 ? ['weak', 'Weak edge'] : ['bad', 'No real edge'];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rs = r => `${r >= 0 ? '+' : '−'}₹${Math.abs(Math.round(r * 1000)).toLocaleString('en-IN')}`;

  // ---------- small pictures of each pattern ----------
  const W = 240, H = 110;
  const line = (pts, cls) => `<polyline class="${cls}" points="${pts.map(([x, y]) => `${x},${y}`).join(' ')}"/>`;
  const buy = (x, y, sell) => `<g class="${sell ? 'ex-sell' : 'ex-buy'}"><circle cx="${x}" cy="${y}" r="5"/><text x="${x}" y="${sell ? y - 10 : y + 18}" text-anchor="middle">${sell ? 'Sell' : 'Buy'}</text></g>`;
  const stop = (x1, x2, y) => `<line class="ex-stop" x1="${x1}" y1="${y}" x2="${x2}" y2="${y}"/><text class="ex-lbl" x="${x2}" y="${y - 3}" text-anchor="end">stop</text>`;
  const candle = (x, o, c, h, l, w = 8) => `<line class="ex-wick" x1="${x}" y1="${h}" x2="${x}" y2="${l}"/><rect class="${c < o ? 'ex-green' : 'ex-red'}" x="${x - w / 2}" y="${Math.min(o, c)}" width="${w}" height="${Math.max(2, Math.abs(c - o))}"/>`;
  const PIC = {
    cross: () => line([[10, 40], [60, 50], [110, 62], [150, 70], [190, 72], [230, 74]], 'ex-slow') + line([[10, 90], [60, 85], [110, 72], [150, 58], [190, 42], [230, 30]], 'ex-fast') + line([[10, 95], [40, 80], [70, 88], [100, 70], [130, 62], [150, 55], [175, 48], [200, 36], [230, 22]], 'ex-price') + buy(140, 63) + `<text class="ex-lbl" x="232" y="88" text-anchor="end">long avg</text><text class="ex-lbl" x="232" y="18" text-anchor="end">short avg</text>`,
    high: () => `<line class="ex-level" x1="10" y1="30" x2="230" y2="30"/><text class="ex-lbl" x="12" y="24">52-week high</text>` + line([[10, 95], [40, 82], [70, 86], [100, 66], [130, 58], [160, 44], [185, 40], [205, 34], [230, 24]], 'ex-price') + buy(205, 34) + stop(170, 235, 70),
    dip: () => line([[10, 95], [60, 82], [110, 70], [160, 58], [230, 42]], 'ex-slow') + line([[10, 85], [40, 70], [70, 55], [95, 45], [115, 55], [135, 66], [150, 62], [175, 46], [205, 32], [230, 20]], 'ex-price') + buy(150, 62) + stop(120, 235, 84) + `<text class="ex-lbl" x="232" y="56" text-anchor="end">average</text>`,
    band: () => line([[10, 30], [80, 28], [150, 34], [230, 26]], 'ex-slow') + line([[10, 90], [80, 88], [150, 94], [230, 86]], 'ex-slow') + line([[10, 60], [50, 50], [90, 66], [120, 82], [140, 92], [160, 80], [190, 66], [230, 58]], 'ex-price') + buy(160, 80) + stop(130, 235, 102),
    breakout: () => `<rect class="ex-zone-n" x="20" y="50" width="150" height="34" rx="4"/><line class="ex-level" x1="20" y1="50" x2="230" y2="50"/>` + line([[20, 70], [40, 56], [60, 78], [80, 58], [100, 80], [120, 60], [140, 76], [160, 56], [180, 44], [205, 30], [230, 18]], 'ex-price') + buy(180, 44) + stop(150, 235, 84) + `<text class="ex-lbl" x="22" y="44">highest high</text>`,
    squeeze: () => line([[10, 20], [60, 40], [110, 52], [150, 54], [190, 40], [230, 16]], 'ex-slow') + line([[10, 100], [60, 84], [110, 72], [150, 70], [190, 78], [230, 92]], 'ex-slow') + line([[10, 60], [40, 70], [70, 56], [100, 66], [125, 60], [150, 62], [170, 50], [195, 36], [230, 22]], 'ex-price') + buy(180, 46) + `<text class="ex-lbl" x="110" y="104" text-anchor="middle">bands squeeze</text>`,
    inside: () => candle(60, 70, 40, 30, 82, 14) + candle(90, 56, 48, 44, 62, 10) + candle(125, 56, 34, 26, 60, 12) + `<line class="ex-level" x1="80" y1="44" x2="200" y2="44"/>` + line([[125, 34], [160, 28], [200, 20], [230, 14]], 'ex-price') + buy(125, 44) + stop(85, 235, 62) + `<text class="ex-lbl" x="90" y="96" text-anchor="middle">pause day</text>`,
    retest: () => `<line class="ex-level" x1="10" y1="58" x2="230" y2="58"/>` + line([[10, 80], [30, 64], [50, 84], [70, 62], [90, 76], [110, 50], [130, 36], [150, 46], [165, 56], [185, 44], [210, 28], [230, 18]], 'ex-price') + buy(165, 56) + stop(140, 235, 70) + `<text class="ex-lbl" x="12" y="52">old ceiling = new floor</text>`,
    zone: () => `<rect class="ex-zone-g" x="10" y="70" width="220" height="18" rx="3"/><text class="ex-lbl" x="14" y="104">buy zone</text>` + line([[10, 20], [40, 30], [70, 26], [100, 46], [130, 58], [150, 74], [168, 68], [190, 50], [230, 30]], 'ex-price') + buy(168, 68) + stop(130, 235, 96),
    zoneShort: () => `<rect class="ex-zone-r" x="10" y="22" width="220" height="18" rx="3"/><text class="ex-lbl" x="14" y="16">sell zone</text>` + line([[10, 96], [40, 86], [70, 90], [100, 70], [130, 56], [150, 36], [168, 42], [190, 62], [230, 86]], 'ex-price') + buy(168, 42, true) + stop(130, 235, 14),
    breakdown: () => `<line class="ex-level" x1="20" y1="64" x2="230" y2="64"/>` + line([[20, 40], [40, 54], [60, 34], [80, 52], [100, 36], [120, 56], [140, 40], [160, 58], [180, 72], [205, 86], [230, 98]], 'ex-price') + buy(180, 72, true) + stop(150, 235, 34) + `<text class="ex-lbl" x="22" y="78">lowest low</text>`,
    soldiers: () => line([[10, 40], [230, 52]], 'ex-slow') + candle(40, 50, 70, 46, 78) + candle(65, 64, 84, 60, 90) + candle(95, 86, 70, 66, 92) + candle(120, 72, 56, 52, 76) + candle(145, 58, 40, 36, 62) + buy(160, 38) + `<text class="ex-lbl" x="232" y="64" text-anchor="end">50-day avg</text>`,
    diverge: () => line([[10, 30], [50, 60], [80, 50], [120, 76], [150, 64], [175, 54], [210, 40], [230, 34]], 'ex-price') + `<line class="ex-level" x1="50" y1="64" x2="120" y2="80"/><text class="ex-lbl" x="122" y="94">price: lower low</text><text class="ex-lbl" x="122" y="104">momentum: higher low</text>` + buy(150, 64),
    star: () => `<rect class="ex-zone-g" x="10" y="72" width="220" height="16" rx="3"/>` + candle(70, 40, 70, 36, 74, 12) + candle(100, 76, 74, 70, 82, 8) + candle(130, 72, 44, 40, 76, 12) + buy(150, 44) + stop(60, 235, 92) + `<text class="ex-lbl" x="14" y="104">buy zone</text>`,
  };
  const pic = k => `<svg class="ex-pic" viewBox="0 0 ${W} ${H}" role="img" aria-label="Pattern picture">${(PIC[k] || PIC.breakout)()}</svg>`;

  const F = { v: 'all', t: 'all', r: 'all' };
  function render(el) {
    const ids = Object.keys(S);
    const order = ids.slice().sort((a, b) => ((TEST[b] || [0, -9])[1]) - ((TEST[a] || [0, -9])[1]));
    const counts = { good: 0, weak: 0, bad: 0 }; order.forEach(id => counts[VERDICT(TEST[id])[0]]++);
    const shown = order.filter(id => (F.v === 'all' || VERDICT(TEST[id])[0] === F.v) && (F.t === 'all' || S[id][0] === F.t) && (F.r === 'all' || ROLE(id)[0] === F.r));
    const name = id => (root.Plain ? Plain.name(id, id) : id);
    const tech = id => { const s = root.MarketMindLibrary && MarketMindLibrary.STRATEGIES.find(x => x.id === id); return s ? s.name : ''; };
    const v = TEST.__verdict;
    el.innerHTML = `
      <div class="ex-intro card">
        <h3>The ${ids.length} strategies, in simple words</h3>
        <p>Each strategy is one rule for <b>when to buy (or sell)</b>, <b>where to put the stop-loss</b> and <b>when to take profit</b>. MarketMind checks every share against all of them every day, and the strategies vote on the overall Buy / Wait / Sell call.</p>
        <p><b>How to read the results:</b> we tested every strategy on 4,502 NSE and BSE shares over about 10 years, counting costs. Imagine you risk <b>₹1,000</b> on each trade (the loss if the stop is hit). The card shows what you would have made or lost <b>on average per trade</b>. A strategy can win less than half its trades and still make money, because its winners are bigger than its losers.</p>
        <div class="ex-legend"><span class="ex-v good">Works a little</span> made money on average, also in recent years <span class="ex-v weak">Weak edge</span> small or unsteady gain <span class="ex-v bad">No real edge</span> made about nothing or lost money</div>
        <p><b>Which ones count (from 28 Dec 2026):</b> only strategies that made money across the whole market get a vote in the Buy / Wait / Sell call: <b>1 counts fully</b> (New long-term uptrend), <b>3 count half</b> (Near 52-week high, Trend turned up, Uptrend dip with momentum returning). The other 20 are still checked and shown on each stock, but don't change the call. Each card has our remark on why.</p>
        <p class="muted small">All strategies voting together (the app's overall call) made ${rs(v[1])} per trade on ₹1,000 risked (${(v[2] * 100).toFixed(0)}% winners). Past results are no promise of future profit; this is education, not investment advice.</p>
      </div>
      <details class="card ex-other">
        <summary><b>Other strategies we tested</b> <span class="muted">— portfolios, sectors, results days and F&O (${OTHER.length})</span></summary>
        <p class="muted small">Tested in Dec 2026 on all NSE and BSE shares (option selling on NSE's own NIFTY option prices), 2016–2026, after costs. Yearly growth is compared with NIFTY 50 (11–12% a year over the same period).</p>
        <div class="ex-other-list">${OTHER.map(([n, what, res, rem, k, app, label]) => `<div class="ex-other-row ${k}">
          <div><h4>${esc(n)} <span class="ex-v ${k}">${label || OTHER_V[k]}</span></h4><p>${esc(what)}</p></div>
          <div><p><b>Result:</b> ${esc(res)}</p><p><b>Our remark:</b> ${esc(rem)}</p><p class="ex-role ${k === 'good' ? 'good' : k === 'weak' ? 'weak' : 'bad'}">${esc(app)}</p></div>
        </div>`).join('')}</div>
      </details>
      <div class="ex-filters">
        <div class="seg">${[['all', `All ${ids.length}`], ['good', `Works a little (${counts.good})`], ['weak', `Weak (${counts.weak})`], ['bad', `No real edge (${counts.bad})`]].map(([k, l]) => `<button type="button" data-fv="${k}" class="${F.v === k ? 'active' : ''}">${l}</button>`).join('')}</div>
        <select id="ex-role" aria-label="Role in the app's call"><option value="all">Counted or not</option><option value="good"${F.r === 'good' ? ' selected' : ''}>Counts fully</option><option value="weak"${F.r === 'weak' ? ' selected' : ''}>Counts half</option><option value="bad"${F.r === 'bad' ? ' selected' : ''}>Shown only</option></select>
        <select id="ex-type" aria-label="Kind of strategy"><option value="all">Every kind</option>${Object.entries(TYPES).map(([k, l]) => `<option value="${k}"${F.t === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <div class="ex-grid">${shown.map(id => {
        const [type, p, words, buys, out, watch] = S[id], t = TEST[id], [vk, vl] = VERDICT(t);
        return `<article class="ex-card ${vk}">
          <header><div><h4>${esc(name(id))}</h4><small class="muted">${esc(tech(id))}</small></div><span class="ex-type">${TYPES[type]}</span></header>
          ${pic(p)}
          <p class="ex-words">${esc(words)}</p>
          <div class="ex-cols"><div><b>${type === 'short' ? 'It sells when' : 'It buys when'}</b><ul>${buys.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
          <div><b>It gets out</b><p>${esc(out)}</p><b>Watch out</b><p>${esc(watch)}</p></div></div>
          ${t ? `<div class="ex-result"><span class="ex-v ${vk}">${vl}</span>
            <div class="ex-nums"><div><small>Average per trade on ₹1,000 risked</small><b class="${t[1] >= 0 ? 'up' : 'down'}">${rs(t[1])}</b></div>
            <div><small>Winning trades</small><b>${Math.round(t[2] * 100)} of 100</b></div>
            <div><small>Earlier years → recent years</small><b><span class="${t[3] >= 0 ? 'up' : 'down'}">${rs(t[3])}</span> → <span class="${t[4] >= 0 ? 'up' : 'down'}">${rs(t[4])}</span></b></div></div>
            <p class="muted small">${t[0].toLocaleString('en-IN')} test trades · made money in ${t[5]} of 10 years</p></div>` : ''}
          ${REMARK[id] ? `<div class="ex-remark"><b>Our remark</b><p>${esc(REMARK[id])}</p><p class="ex-role ${ROLE(id)[0]}">${ROLE(id)[1]}</p></div>` : ''}
          <footer><button type="button" class="btn-secondary btn-small" data-find="${id}">Find stocks today</button></footer>
        </article>`;
      }).join('') || '<p class="home-empty">No strategy matches these filters.</p>'}</div>`;
    el.querySelectorAll('[data-fv]').forEach(b => { b.onclick = () => { F.v = b.dataset.fv; render(el); }; });
    const ty = el.querySelector('#ex-type'); if (ty) ty.onchange = () => { F.t = ty.value; render(el); };
    const ro = el.querySelector('#ex-role'); if (ro) ro.onchange = () => { F.r = ro.value; render(el); };
    el.querySelectorAll('[data-find]').forEach(b => { b.onclick = () => { if (root.app && app.useStrategy) app.useStrategy(b.dataset.find); }; });
  }

  root.Explain = { render, TEST, S };
})(typeof window !== 'undefined' ? window : globalThis);
