use std::io::{self, BufRead, Write};
use tinytranslate::Translator;

/// 加载内置英译中模型。每行收发一批字符串，保留字幕中的换行和引号；输入关闭时退出。
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut translator = Translator::from_bytes(
        include_bytes!("../.cache/core.ttpack"),
        include_bytes!("../.cache/en.ttpack"),
        include_bytes!("../.cache/en_in.ttpack"),
        include_bytes!("../.cache/zh.ttpack"),
        include_bytes!("../.cache/zh_out.ttpack"),
    )?;
    let cores = std::thread::available_parallelism()?.get();
    translator.set_threads((cores / 2).clamp(1, 3));
    let mut out = io::stdout().lock();
    writeln!(out, "ready")?;
    out.flush()?;
    for line in io::stdin().lock().lines() {
        let mut batch: Vec<String> = serde_json::from_str(&line?)?;
        for text in &mut batch {
            *text = translator.translate(text, false);
        }
        writeln!(out, "{}", serde_json::to_string(&batch)?)?;
        out.flush()?;
    }
    Ok(())
}
