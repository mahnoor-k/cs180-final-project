/** Late-bound hooks the renderer registers, so command code doesn't import the WebGL module directly. */
export const runtime = {
  /** copy the object's current appearance (frame × mask) into a frozen snapshot slot owned by `effectId` */
  captureFreeze: (_objId: string, _effectId: string): boolean => false,
  /** RGBA PNG (base64, no prefix) of the object's current pixels, cropped to its padded bbox */
  captureObject: async (_objId: string): Promise<{ image: string; box: [number, number, number, number] } | null> => null,
  /** install a generated sprite for an effect */
  setSprite: async (_effectId: string, _pngB64: string, _box: [number, number, number, number]): Promise<boolean> => false,
  /** low-res JPEG (base64, no prefix) of the current frame for optional Claude vision context */
  snapshotJpeg: async (_maxW: number): Promise<string | null> => null,
  /** the camera image currently on screen (live video, or the frame the masks belong to) */
  source: (): HTMLVideoElement | ImageBitmap | null => null,
  /** un-mirrored JPEG (base64, no prefix) of the current composited frame, at most `maxW` wide */
  captureFrame: async (_maxW: number): Promise<{ image: string; w: number; h: number } | null> => null,
  /** marks the time the next frame containing a just-applied effect is rendered */
  markEffect: (_t0: number, _cb: (ms: number) => void) => {},
}
