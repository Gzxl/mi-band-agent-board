import AppKit

// Draw the UI components directly in the two physical screen orientations.
func rgb(_ n: Int) -> NSColor {
    NSColor(srgbRed: CGFloat((n>>16)&255)/255, green: CGFloat((n>>8)&255)/255,
            blue: CGFloat(n&255)/255, alpha: 1)
}
func bitmap(_ width: Int, _ height: Int, _ angle: Int, _ path: String, draw: () -> Void) throws {
    let w = angle == 0 ? width : height
    let h = angle == 0 ? height : width
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)!
    let ctx = NSGraphicsContext.current!.cgContext
    ctx.translateBy(x: CGFloat(w)/2, y: CGFloat(h)/2)
    ctx.rotate(by: -CGFloat(angle) * .pi/180)
    ctx.translateBy(x: -CGFloat(width)/2, y: -CGFloat(height)/2)
    NSColor.black.setFill()
    NSRect(x: 0,y: 0,width: width,height: height).fill()
    draw()
    NSGraphicsContext.restoreGraphicsState()
    try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}
func label(_ text: String, _ x: CGFloat, _ y: CGFloat, _ font: NSFont, _ color: NSColor) {
    let str = NSAttributedString(string: text, attributes: [.font:font, .foregroundColor:color])
    let size = str.size()
    str.draw(at: NSPoint(x: round(x-size.width/2), y: round(y-size.height/2)))
}
let states: [String:(String, Int)] = [
    "idle":("空闲",0x43ed98), "running":("运行中",0xffd338),
    "waiting":("等你处理",0xff585e), "error":("异常",0xff585e),
    "offline":("未同步",0xa1afbe)
]
let noLocalData = ("暂无数据",0xa1afbe)
func tile(_ agent: String, _ key: String) {
    let (text, hex) = key == "local" ? noLocalData : states[key]!
    let accent = rgb(hex)
    let area = NSBezierPath(roundedRect: NSRect(x: 1,y: 1,width: 198,height: 118), xRadius: 26,yRadius: 26)
    accent.withAlphaComponent(0.105).setFill()
    area.fill()
    accent.withAlphaComponent(0.44).setStroke()
    area.lineWidth = 2
    area.stroke()
    let name = agent == "codex" ? "Codex" : "Antigravity"
    let font = NSFont.systemFont(ofSize: 23, weight: .semibold)
    let x = round(100 - ((name as NSString).size(withAttributes:[.font:font]).width + 37)/2)
    let lamp = NSBezierPath(ovalIn:NSRect(x:x,y:72,width:26,height:26))
    if key == "offline" || key == "local" {
        accent.setStroke()
        lamp.lineWidth = 3
        lamp.stroke()
    } else {
        accent.withAlphaComponent(0.18).setFill()
        NSBezierPath(ovalIn:NSRect(x:x-5,y:67,width:36,height:36)).fill()
        accent.setFill()
        lamp.fill()
    }
    label(name, 118.5, 85, font, .white)
    label(text, 100, 38, NSFont(name:"PingFangSC-Semibold", size: text.count == 4 ? 40 : 45)!, accent)
}
func digit(_ c: Character) {
    label(String(c), 15, 27, NSFont.monospacedDigitSystemFont(ofSize: 46, weight: .bold), .white)
}
for angle in [90,270] {
    try bitmap(200,120,angle,"agent-board/assets/status/antigravity-local-\(angle).png") { tile("antigravity","local") }
    for agent in ["codex","antigravity"] {
        for key in states.keys {
            try bitmap(200,120,angle,"agent-board/assets/status/\(agent)-\(key)-\(angle).png") { tile(agent,key) }
        }
    }
    for c in "0123456789:" {
        let name = c == ":" ? "colon" : String(c)
        try bitmap(30,54,angle,"agent-board/assets/clock/\(name)-\(angle).png") { digit(c) }
    }
}
try bitmap(541,212,0,"band-preview.png") {
    let ctx = NSGraphicsContext.current!.cgContext
    func place(_ x: Int, _ y: Int, draw: () -> Void) {
        ctx.saveGState()
        ctx.translateBy(x: CGFloat(x), y: CGFloat(y))
        draw()
        ctx.restoreGState()
    }
    for (i,c) in "16:28".enumerated() { place(195+i*30,150) { digit(c) } }
    place(64,26) { tile("codex","running") }
    place(276,26) { tile("antigravity","waiting") }
}

let detailDir = "agent-board/assets/detail"
try FileManager.default.createDirectory(atPath:detailDir, withIntermediateDirectories:true)
let statusLabels = states.merging(["approve":("待批准",0xff585e), "answer":("待回答",0xff585e), "local":noLocalData]) { old,_ in old }
func piece(_ key: String, _ width: Int, _ height: Int, paint: () -> Void) throws {
    for angle in [90,270] {
        try bitmap(width,height,angle,"\(detailDir)/\(key)-\(angle).png", draw:paint)
    }
}
let soft = rgb(0xa7c1d6)
func chinese(_ size: CGFloat) -> NSFont { NSFont(name:"PingFangSC-Semibold", size:size)! }
for (key, name) in ["codex":"Codex", "antigravity":"Antigravity", "batch":"多项任务"] {
    try piece("notice-"+key,380,148) {
        let card = NSBezierPath(roundedRect:NSRect(x:2,y:2,width:376,height:144),xRadius:32,yRadius:32)
        rgb(0x061c13).setFill()
        card.fill()
        rgb(0x237d51).setStroke()
        card.lineWidth = 3
        card.stroke()
        label(name,190,107,chinese(34),.white)
        let check = NSBezierPath()
        check.move(to:NSPoint(x:79,y:51))
        check.line(to:NSPoint(x:94,y:36))
        check.line(to:NSPoint(x:121,y:67))
        check.lineCapStyle = .round
        check.lineJoinStyle = .round
        check.lineWidth = 8
        rgb(0x43ed98).setStroke()
        check.stroke()
        label("已完成",219,52,chinese(54),rgb(0x43ed98))
    }
}
// Three 132 × 148 targets and two 12-point gaps fill the 420-point menu.
for (key, title, tint, background) in [
    ("flip", "翻转 180°", 0xd6e8ff, 0x111d2d),
    ("sync", "立即同步", 0x70e7ff, 0x05232a),
    ("exit", "退出看板", 0xff9693, 0x2c1016)
] {
    for angle in [90, 270] {
        try bitmap(132,148,angle,"agent-board/assets/status/\(key)-\(angle).png") {
            let color = rgb(tint)
            let card = NSBezierPath(roundedRect:NSRect(x:1,y:1,width:130,height:146),xRadius:24,yRadius:24)
            rgb(background).setFill()
            card.fill()
            color.withAlphaComponent(0.48).setStroke()
            card.lineWidth = 2
            card.stroke()
            let icon = NSBezierPath()
            icon.lineWidth = 5
            icon.lineCapStyle = .round
            icon.lineJoinStyle = .round
            func line(_ points: [(CGFloat, CGFloat)]) {
                for (i, p) in points.enumerated() {
                    let pt = NSPoint(x:66+p.0, y:99+p.1)
                    if i == 0 { icon.move(to:pt) } else { icon.line(to:pt) }
                }
            }
            if key == "exit" {
                line([(1,12),(1,21),(-20,21),(-20,-21),(1,-21),(1,-12)])
                line([(-7,0),(23,0)])
                line([(13,10),(23,0),(13,-10)])
            } else if key == "sync" {
                icon.appendArc(withCenter:NSPoint(x:66,y:99),radius:20,startAngle:176,endAngle:25,clockwise:true)
                line([(6,9),(19,8),(20,21)])
                icon.move(to:NSPoint(x:86,y:98))
                icon.appendArc(withCenter:NSPoint(x:66,y:99),radius:20,startAngle:-4,endAngle:-155,clockwise:true)
                line([(-6,-9),(-19,-8),(-20,-21)])
            } else {
                icon.move(to:NSPoint(x:56,y:81))
                icon.appendArc(withCenter:NSPoint(x:69,y:99),radius:18,startAngle:-90,endAngle:180,clockwise:false)
                line([(-26,11),(-15,0),(-4,11)])
            }
            color.setStroke()
            icon.stroke()
            label(title,66,43,chinese(key == "flip" ? 26 : 28),color)
        }
    }
}
for agent in ["codex","antigravity"] {
    try piece(agent,184,64) {
        let name = agent == "codex" ? "Codex" : "Antigravity"
        let font = NSFont.systemFont(ofSize:agent == "codex" ? 38 : 30, weight:.bold)
        let width = (name as NSString).size(withAttributes:[.font:font]).width
        label(name,5+width/2,32,font,.white)
    }
}
for (key, (title, color)) in statusLabels {
    try piece(key,200,64) {
        let size: CGFloat = title.count == 4 ? 48 : 51
        label(title,196-CGFloat(title.count)*size/2,32,chinese(size),rgb(color))
    }
}
for (key,text) in ["used":"已用","active":"进行","donecount":"完成","tool":"工具","project":"项目","back":"轻点返回","sync":"请检查电脑连接","empty":"暂无任务","blank":"暂无记录",
                   "local-only":"本机暂无新状态", "cloud-off":"云端任务未接入"] {
    let w = text.count*34
    try piece(key,w,44) { label(text,CGFloat(w)/2,22,chinese(31),soft) }
}
try piece("timer",40,44) {
    let path = NSBezierPath(ovalIn:NSRect(x:3,y:7,width:30,height:30))
    path.move(to:NSPoint(x:18,y:31))
    path.line(to:NSPoint(x:18,y:22))
    path.line(to:NSPoint(x:25,y:18))
    path.lineWidth = 3
    path.lineCapStyle = .round
    soft.setStroke()
    path.stroke()
}
let alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.%+<>/()?~: …理财手环项目看板工作空间桌面文件夹个人开发测试代码学习助手工具服务应用前后端数据自动化脚本设计新建管理系统智能本地模型网站小程序移动客户端笔记旅行照片优化横屏详情布局显示推送通知修复版本发布更新任务切换"
for c in Set(alphabet) {
    let code = Int(c.unicodeScalars.first!.value)
    let width = c == " " ? 12 : (code > 127 ? 34 : 21)
    try piece("g\(code)",width,44) {
        let font = code > 127 ? chinese(32) : NSFont.monospacedSystemFont(ofSize:32,weight:.semibold)
        label(String(c),CGFloat(width)/2,22,font,.white)
    }
}

for side in ["prev","next"] {
    try piece(side,68,140) {
        let area = NSBezierPath(roundedRect:NSRect(x:6,y:14,width:56,height:112),xRadius:27,yRadius:27)
        rgb(0x132330).setFill()
        area.fill()
        let arrow = NSBezierPath()
        let d:CGFloat = side == "prev" ? -1 : 1
        arrow.move(to:NSPoint(x:34-8*d,y:88))
        arrow.line(to:NSPoint(x:34+8*d,y:70))
        arrow.line(to:NSPoint(x:34-8*d,y:52))
        arrow.lineWidth = 6
        arrow.lineCapStyle = .round
        arrow.lineJoinStyle = .round
        rgb(0xbfe2ff).setStroke()
        arrow.stroke()
    }
}

// 0.0.2: composable counters keep the asset count independent of session count.
for key in ["running","waiting","error"] {
    try piece("frame-"+key,200,120) {
        let area = NSBezierPath(roundedRect:NSRect(x:1,y:1,width:198,height:118), xRadius:26,yRadius:26)
        rgb(states[key]!.1).withAlphaComponent(0.5).setStroke()
        area.lineWidth = 2
        area.stroke()
    }
    for agent in ["codex","antigravity"] {
        try piece(agent+"-"+key,200,40) {
            let color = rgb(states[key]!.1)
            let name = agent == "codex" ? "Codex" : "Antigravity"
            let font = NSFont.systemFont(ofSize:23,weight:.semibold)
            let w = (name as NSString).size(withAttributes:[.font:font]).width
            let x = (200-w-33)/2
            color.setFill()
            NSBezierPath(ovalIn:NSRect(x:x,y:8,width:24,height:24)).fill()
            label(name,116,20,font,.white)
        }
    }
}
for (key,title) in ["running":"运行中","attention":"需处理","answer":"待回答","approve":"待批准","error":"异常"] {
    try piece("count-"+key,108,40) {
        label(title,54,20,chinese(34),rgb(key == "running" ? 0xffd338 : 0xff585e))
    }
}
for c in "#×!" {
    try piece("g"+String(c.unicodeScalars.first!.value),21,44) {
        label(String(c),10.5,22,NSFont.monospacedSystemFont(ofSize:32,weight:.semibold),c == "!" ? rgb(0xff585e) : .white)
    }
}
for (key,title) in ["more":"更多信息","flip":"翻转","syncAction":"同步","less":"任务详情"] {
    try piece("action-"+key,132,130) {
        let area=NSBezierPath(roundedRect:NSRect(x:3,y:3,width:126,height:124),xRadius:24,yRadius:24)
        rgb(0x142633).setFill()
        area.fill()
        label(title,66,65,chinese(title.count==4 ? 28 : 33),rgb(0xd5edff))
    }
}
for (key,title) in ["finished":"已完成","loading":"加载中","info":"详情","unsure":"待核实"] {
    try piece(key,200,64) { label(title,111,32,chinese(46),key=="finished" ? rgb(0x43ed98) : soft) }
}
for (key, width) in [("switch",72),("step",36)] {
    try piece(key,width,44) {
        rgb(0x132b40).setFill()
        NSBezierPath(roundedRect:NSRect(x:3,y:1,width:width-4,height:42),xRadius:13,yRadius:13).fill()
        let ink = rgb(0x91ddff)
        if key == "switch" {
            label("切换",37,22,chinese(27),ink)
        } else {
            let arrow = NSBezierPath()
            for d: CGFloat in [-1,1] {
                arrow.move(to:NSPoint(x:11,y:22+4*d))
                arrow.line(to:NSPoint(x:19,y:22+12*d))
                arrow.line(to:NSPoint(x:27,y:22+4*d))
            }
            ink.setStroke()
            arrow.lineWidth = 3.5
            arrow.lineJoinStyle = .round
            arrow.lineCapStyle = .round
            arrow.stroke()
        }
    }
}

// Keep each usage window's percentage independent of the task status.
for (tone,hex) in ["green":0x43ed98, "yellow":0xffd338, "red":0xff585e] {
    for c in "0123456789%" {
        try piece("quota-"+tone+"-g"+String(c.unicodeScalars.first!.value),21,44) {
            label(String(c),10.5,22,NSFont.monospacedSystemFont(ofSize:32,weight:.semibold),rgb(hex))
        }
    }
}

// Compact labels leave room for two independent 100% windows at 384 px.
for (key,title,w,size) in [
    ("agy-local","AGY 本机",184,35), ("agy-cloud","AGY 云端",184,35),
    ("remaining","剩余",54,25), ("week","周",30,27), ("hours5","5H",34,25),
    ("gemini","Gemini",80,23), ("claude-gpt","C+GPT",80,23),
    ("resets","重置",60,28), ("times","次",30,27),
    ("cloud-stale","云端状态已过期",238,31), ("cloud-partial","云端数据不完整",238,31),
    ("data-gap","暂无可靠状态",204,31), ("gap","数据不完整",170,31)
] {
    let h = key.hasPrefix("agy-") ? 64 : 44
    try piece(key,w,h) {
        label(title,CGFloat(w)/2,CGFloat(h)/2,chinese(CGFloat(size)),h == 64 ? .white : soft)
    }
}
