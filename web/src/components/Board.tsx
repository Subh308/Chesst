import type { DragEvent } from 'react';

export type Piece = { square: string; color: 'w' | 'b'; type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k' };
export type BoardMap = Record<string, Piece | undefined>;

const symbols: Record<string, string> = {
  wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙',
  bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟',
};

export function piecesFromFen(fen: string): Piece[] {
  const rows = fen.split(' ')[0].split('/');
  const pieces: Piece[] = [];
  rows.forEach((row, rowIndex) => {
    let file = 0;
    for (const char of row) {
      if (/\d/.test(char)) { file += Number(char); continue; }
      const color = char === char.toUpperCase() ? 'w' : 'b';
      pieces.push({ square: `${'abcdefgh'[file]}${8 - rowIndex}`, color, type: char.toLowerCase() as Piece['type'] });
      file += 1;
    }
  });
  return pieces;
}

export function fenFromPieces(pieces: Piece[], turn = 'w') {
  const rows: string[] = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = ''; let empty = 0;
    for (const file of 'abcdefgh') {
      const piece = pieces.find((p) => p.square === `${file}${rank}`);
      if (!piece) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      const code = piece.color === 'w' ? piece.type.toUpperCase() : piece.type;
      row += code;
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return `${rows.join('/')} ${turn} - - 0 1`;
}

interface BoardProps {
  pieces: Piece[];
  selected?: string | null;
  legalSquares?: string[];
  lastMove?: [string, string] | null;
  flipped?: boolean;
  disabled?: boolean;
  onSquare: (square: string) => void;
  onDropPiece?: (from: string, to: string) => void;
}

export function Board({ pieces, selected, legalSquares = [], lastMove, flipped = false, disabled = false, onSquare, onDropPiece }: BoardProps) {
  const map: BoardMap = Object.fromEntries(pieces.map((piece) => [piece.square, piece]));
  const files = flipped ? 'hgfedcba' : 'abcdefgh';
  const ranks = flipped ? [1,2,3,4,5,6,7,8] : [8,7,6,5,4,3,2,1];

  const drop = (event: DragEvent<HTMLButtonElement>, square: string) => {
    event.preventDefault();
    const from = event.dataTransfer.getData('text/plain');
    if (from && onDropPiece) onDropPiece(from, square);
  };

  return (
    <div className="board" role="grid" aria-label="Chessboard">
      {ranks.flatMap((rank) => files.split('').map((file) => {
        const square = `${file}${rank}`;
        const piece = map[square];
        const light = ('abcdefgh'.indexOf(file) + rank) % 2 === 0;
        const isLegal = legalSquares.includes(square);
        const isLast = Boolean(lastMove?.includes(square));
        return (
          <button
            key={square}
            type="button"
            role="gridcell"
            aria-label={`${square}${piece ? ` ${piece.color === 'w' ? 'white' : 'black'} ${piece.type}` : ''}`}
            className={`square ${light ? 'light' : 'dark'} ${selected === square ? 'selected' : ''} ${isLast ? 'last-move' : ''} ${isLegal ? 'legal' : ''}`}
            onClick={() => !disabled && onSquare(square)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => !disabled && drop(event, square)}
          >
            {piece && <span className={`piece ${piece.color === 'w' ? 'white-piece' : 'black-piece'}`} draggable={!disabled} onDragStart={(event) => event.dataTransfer.setData('text/plain', square)}>{symbols[`${piece.color}${piece.type}`]}</span>}
            {file === (flipped ? 'h' : 'a') && <span className={`coord rank-coord ${light ? 'coord-dark' : 'coord-light'}`}>{rank}</span>}
            {rank === (flipped ? 1 : 8) && <span className={`coord file-coord ${light ? 'coord-dark' : 'coord-light'}`}>{file}</span>}
            {isLegal && <span className={piece ? 'legal-capture' : 'legal-dot'} />}
          </button>
        );
      }))}
    </div>
  );
}
