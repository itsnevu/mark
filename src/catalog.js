export const CATALOG = [
  { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', group: 'Layer 1' },
  { id: 'ethereum', symbol: 'ETH', name: 'Ethereum', group: 'Layer 1' },
  { id: 'solana', symbol: 'SOL', name: 'Solana', group: 'Layer 1' },
  { id: 'avalanche-2', symbol: 'AVAX', name: 'Avalanche', group: 'Layer 1' },
  { id: 'cardano', symbol: 'ADA', name: 'Cardano', group: 'Layer 1' },
  { id: 'polkadot', symbol: 'DOT', name: 'Polkadot', group: 'Layer 1' },
  { id: 'chainlink', symbol: 'LINK', name: 'Chainlink', group: 'Infra' },
  { id: 'uniswap', symbol: 'UNI', name: 'Uniswap', group: 'DeFi' },
  { id: 'aave', symbol: 'AAVE', name: 'Aave', group: 'DeFi' },
  { id: 'maker', symbol: 'MKR', name: 'Maker', group: 'DeFi' },
  { id: 'dogecoin', symbol: 'DOGE', name: 'Dogecoin', group: 'Meme' },
  { id: 'shiba-inu', symbol: 'SHIB', name: 'Shiba Inu', group: 'Meme' },
  { id: 'pepe', symbol: 'PEPE', name: 'Pepe', group: 'Meme' },
  { id: 'tether', symbol: 'USDT', name: 'Tether', group: 'Stablecoin' },
  { id: 'usd-coin', symbol: 'USDC', name: 'USD Coin', group: 'Stablecoin' },
];

export const MAX_WATCH = 8;
export const DEFAULT_WATCH = ['BTC', 'ETH', 'SOL'];
export const bySymbol = new Map(CATALOG.map((c) => [c.symbol, c]));
