/* Generate the matrix locally. Do not forward an invitation to an external QR API. */
import qrcode from 'qrcode-generator';

export function invitationGrid(link) {
  const qr = qrcode(0, 'M');
  qr.addData(link, 'Byte');
  qr.make();
  const cells = qr.getModuleCount();
  const width = cells + 8;
  return { width, dark:(x,y) => x >= 4 && x < cells+4 && y >= 4 && y < cells+4 && qr.isDark(y-4,x-4) };
}
export function paintInvitation(canvas, link) {
  const grid = invitationGrid(link);
  const scale = Math.max(4, Math.ceil(400 / grid.width));
  const extent = grid.width * scale;
  canvas.width = canvas.height = extent;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,extent,extent);
  ctx.fillStyle='#080e17';
  for(let y=0;y<grid.width;y++){
    for(let x=0;x<grid.width;x++){
      if(grid.dark(x,y))ctx.fillRect(x*scale,y*scale,scale,scale);
    }
  }
}
