'use strict';
(() => {
  const LIST = [
    { key: 'kina', kind: 'cur', name: 'Kina' },
    { key: 'boundKina', kind: 'cur', name: 'Kina (Bound)' },
    { key: 'odyle', kind: 'tix', name: 'Odyle Energy' },
    { key: 'shugo', kind: 'tix', name: 'Shugo Festival Keys' },
    { key: 'invasion', kind: 'tix', name: 'Dimensional Invasion Keys' },
    { key: 'nightmare', kind: 'tix', name: 'Nightmare' },
    { key: 'awakening', kind: 'tix', name: 'Ascension Trial' },
    { key: 'abyss', kind: 'cur', name: 'Abyss Points' },
    { key: 'oath', kind: 'cur', name: 'Oath Coin' },
    { key: 'pass', kind: 'cur', name: 'Daeva Pass Shop Coin' },
    { key: 'phantasmal', kind: 'cur', name: 'Phantasmal Fragment' },
    { key: 'centuryroot', kind: 'cur', name: 'Centuryroot Token' },
    { key: 'enhance', kind: 'cur', name: 'Enhance Stone' },
    { key: 'voucher', kind: 'cur', name: 'Customization Voucher (Bound)' },
  ];
  const byKey = Object.fromEntries(LIST.map((c) => [c.key, c]));
  const icon = (key) => (byKey[key] ? `../../assets/currency/${key}.webp` : null);
  function valueOf(c, key) {
    const k = byKey[key];
    if (!c || !k) return null;
    if (k.kind === 'cur') {
      const x = (c.currencies || []).find((y) => y.key === key);
      if (x) return { v: x.amount, bonus: 0, max: null, at: x.at || 0 };
      return c.walletAt > 0 ? { v: 0, bonus: 0, max: null, at: c.walletAt } : null;
    }
    const x = (c.tickets || []).find((y) => y.key === key);
    return x ? { v: x.count, bonus: x.bonus || 0, max: x.max || null, at: x.at || 0 } : null;
  }
  const picked = (show) => [...new Set(Array.isArray(show) ? show : [])].filter((k) => byKey[k]);
  window.DMCurrencies = { LIST, byKey, icon, valueOf, picked };
})();
