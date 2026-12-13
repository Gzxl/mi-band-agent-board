import AppKit
struct Piece: Decodable {
    var src:String
    var x,y,w,h:CGFloat
}
for name in CommandLine.arguments.count > 1 ? Array(CommandLine.arguments.dropFirst()) : ["codex","antigravity"] {
    let data = try Data(contentsOf: URL(fileURLWithPath:"dist/preview/band-layout-\(name).json"))
    let pieces = try JSONDecoder().decode([Piece].self,from:data)
    let rep = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:541,pixelsHigh:212,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep:rep)!
    let ctx = NSGraphicsContext.current!.cgContext
    ctx.addPath(CGPath(roundedRect:CGRect(x:0,y:0,width:541,height:212),cornerWidth:106,cornerHeight:106,transform:nil))
    ctx.clip()
    NSColor.black.setFill()
    NSRect(x:0,y:0,width:541,height:212).fill()
    ctx.translateBy(x:541,y:0)
    ctx.rotate(by:.pi/2)
    for p in pieces {
        let img = NSImage(contentsOfFile:"agent-board"+p.src)!
        img.draw(in:NSRect(x:p.x,y:541-p.y-p.h,width:p.w,height:p.h))
    }
    NSGraphicsContext.restoreGraphicsState()
    try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:"band-detail-\(name).png"))
}
