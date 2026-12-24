export type Difficulty = 'Easy' | 'Medium' | 'Hard' | 'Expert';

const skill: Record<Difficulty, number> = { Easy: 2, Medium: 7, Hard: 13, Expert: 18 };

export class StockfishClient {
  private worker: Worker;
  private ready: Promise<void>;
  private readyResolve!: () => void;
  private pending: ((move: string) => void) | null = null;
  private failed = false;

  constructor() {
    this.ready = new Promise((resolve) => { this.readyResolve = resolve; });
    this.worker = new Worker('/engine/stockfish-19-lite-single.js');
    this.worker.onmessage = (event: MessageEvent<string>) => {
      const line = String(event.data ?? '');
      if (line === 'uciok' || line === 'readyok') this.readyResolve();
      if (line.startsWith('bestmove ') && this.pending) {
        const move = line.split(/\s+/)[1];
        const resolve = this.pending;
        this.pending = null;
        resolve(move);
      }
    };
    this.worker.onerror = () => { this.failed = true; this.pending?.(''); this.pending = null; };
    this.worker.postMessage('uci');
  }

  async bestMove(fen: string, difficulty: Difficulty): Promise<string> {
    if (this.failed) throw new Error('Stockfish could not start. Check that its WASM files were copied into /engine.');
    await this.ready;
    this.worker.postMessage(`setoption name Skill Level value ${skill[difficulty]}`);
    this.worker.postMessage(`position fen ${fen}`);
    this.worker.postMessage('go movetime 900');
    return new Promise((resolve, reject) => {
      this.pending = resolve;
      window.setTimeout(() => {
        if (this.pending === resolve) { this.pending = null; reject(new Error('Chess engine timed out')); }
      }, 7000);
    });
  }

  stop() { this.worker.postMessage('stop'); }
  dispose() { this.stop(); this.worker.terminate(); }
}
