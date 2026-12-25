/** Reads the PDF files the app makes. It finds objects by the file's table, so wrong offsets are noticed. */
export function readPdf(file: Buffer): { title: string; pages: { size: number[]; image: Buffer }[] } {
  const text = file.toString('latin1');
  if (!text.startsWith('%PDF-1.4\n') || !text.endsWith('%%EOF\n')) throw new Error('Not a whole PDF file');
  const table = text.slice(Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1]));
  const [head, count] = /^xref\n0 (\d+)\n/.exec(table)!;
  const readObject = (id: number): { start: number; content: string } => {
    if (id >= Number(count)) throw new Error(`Object ${id} is not in the table`);
    const line = table.slice(head.length + id * 20, head.length + (id + 1) * 20);
    const start = Number(/^(\d{10}) 00000 n \n$/.exec(line)![1]);
    const name = `${id} 0 obj\n`;
    if (!text.startsWith(name, start)) throw new Error(`Object ${id} is somewhere else`);
    return { start: start + name.length, content: text.slice(start + name.length, text.indexOf('\n', start + name.length)) };
  };
  const refer = (content: string, key: string) => Number(new RegExp(`/${key} (\\d+) 0 R`).exec(content)![1]);
  const readStream = (id: number): Buffer => {
    const { start, content } = readObject(id);
    const begin = start + content.length + '\nstream\n'.length;
    const end = begin + Number(/\/Length (\d+)/.exec(content)![1]);
    if (!text.startsWith('\nendstream\nendobj\n', end)) throw new Error(`Stream ${id} has another length`);
    return file.subarray(begin, end);
  };

  const trailer = table.slice(table.indexOf('trailer'));
  const title = /\/Title <FEFF([0-9a-f]*)>/.exec(readObject(refer(trailer, 'Info')).content)![1];
  const list = readObject(refer(readObject(refer(trailer, 'Root')).content, 'Pages')).content;
  const ids = [.../\/Kids \[(.*)\]/.exec(list)![1].matchAll(/(\d+) 0 R/g)].map((match) => Number(match[1]));
  return {
    title: Buffer.from(title, 'hex').swap16().toString('utf16le'),
    pages: ids.map((id) => {
      const { content } = readObject(id);
      const size = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(content)!.slice(1).map(Number);
      const drawing = readStream(refer(content, 'Contents')).toString();
      if (drawing !== `q ${size[0]} 0 0 ${size[1]} 0 0 cm /Page Do Q`) throw new Error(`Page ${id} is not filled by its image`);
      return { size, image: readStream(refer(content, 'Page')) };
    }),
  };
}
