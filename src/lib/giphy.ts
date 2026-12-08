/* GIFs from the picker are stored at Giphy's 200px size (GifPicker:
   fixed_width), which looked like a thumbnail on the feed's wide card.
   Where a GIF is shown large, ask Giphy for the full-size animated WebP
   of the same GIF; anything else passes through. */
export function largeGif(url: string): string {
  return /^https:\/\/media\d*\.giphy\.com\/media\//.test(url)
    ? url.replace(/\/\d+w?\.gif(\?.*)?$/, "/giphy.webp")
    : url;
}
