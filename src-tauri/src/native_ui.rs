//! Native shell polish: synchronizes OS window chrome, background color, and
//! iOS status bar / keyboard style with the active Ting theme, and exposes
//! lightweight Taptic Engine / Force Touch haptic feedback.

fn parse_hex_rgb(hex: &str) -> Option<(u8, u8, u8)> {
    let raw = hex.trim().strip_prefix('#')?;
    if raw.len() != 6 || !raw.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let r = u8::from_str_radix(&raw[0..2], 16).ok()?;
    let g = u8::from_str_radix(&raw[2..4], 16).ok()?;
    let b = u8::from_str_radix(&raw[4..6], 16).ok()?;
    Some((r, g, b))
}

fn haptic_code(style: &str) -> Option<i32> {
    match style {
        "selection" => Some(0),
        "light" => Some(1),
        "medium" => Some(2),
        "success" => Some(3),
        "warning" => Some(4),
        _ => None,
    }
}

#[tauri::command]
pub fn set_native_appearance(
    window: tauri::WebviewWindow,
    dark: bool,
    bg: String,
) -> Result<(), String> {
    let Some((r, g, b)) = parse_hex_rgb(&bg) else {
        return Ok(());
    };
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    {
        window
            .with_webview(move |webview| {
                unsafe extern "C" {
                    fn ting_set_native_appearance(
                        webview: *mut std::ffi::c_void,
                        controller: *mut std::ffi::c_void,
                        dark: std::os::raw::c_int,
                        r: u8,
                        g: u8,
                        b: u8,
                    );
                }
                #[cfg(target_os = "ios")]
                let controller = webview.view_controller();
                #[cfg(target_os = "macos")]
                let controller = std::ptr::null_mut();
                unsafe {
                    ting_set_native_appearance(
                        webview.inner(),
                        controller,
                        i32::from(dark),
                        r,
                        g,
                        b,
                    );
                }
            })
            .map_err(|_| "无法同步原生外观".to_string())?;
    }
    #[cfg(all(desktop, not(target_os = "macos")))]
    {
        let _ = (r, g, b);
        let theme = if dark {
            tauri::Theme::Dark
        } else {
            tauri::Theme::Light
        };
        let _ = window.set_theme(Some(theme));
    }
    #[cfg(target_os = "android")]
    {
        let _ = (window, dark, r, g, b);
    }
    Ok(())
}

#[tauri::command]
pub fn native_haptic(style: String) {
    let Some(code) = haptic_code(&style) else {
        return;
    };
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    {
        unsafe extern "C" {
            fn ting_trigger_haptic(style: std::os::raw::c_int);
        }
        unsafe {
            ting_trigger_haptic(code);
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    {
        let _ = code;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_hex_colors_and_rejects_malformed_values() {
        assert_eq!(parse_hex_rgb("#f8faf5"), Some((0xf8, 0xfa, 0xf5)));
        assert_eq!(parse_hex_rgb(" #111923 "), Some((0x11, 0x19, 0x23)));
        assert_eq!(parse_hex_rgb("#fff"), None);
        assert_eq!(parse_hex_rgb("111923"), None);
        assert_eq!(parse_hex_rgb("#gggggg"), None);
    }

    #[test]
    fn maps_known_haptic_styles_only() {
        assert_eq!(haptic_code("selection"), Some(0));
        assert_eq!(haptic_code("light"), Some(1));
        assert_eq!(haptic_code("medium"), Some(2));
        assert_eq!(haptic_code("success"), Some(3));
        assert_eq!(haptic_code("warning"), Some(4));
        assert_eq!(haptic_code("unknown"), None);
    }
}
