#import <TargetConditionals.h>
#import <WebKit/WebKit.h>
#if TARGET_OS_IPHONE
#import <UIKit/UIKit.h>
#else
#import <AppKit/AppKit.h>
#endif

// Called by Tauri's with_webview on the UI thread. Do not replace the scroll
// delegate: WebKit needs it for keyboard avoidance and normal content scrolling.
void ting_disable_page_zoom(void *pointer) {
    WKWebView *webView = (__bridge WKWebView *)pointer;
    webView.pageZoom = 1.0;
    webView.allowsBackForwardNavigationGestures = NO;
    webView.allowsLinkPreview = NO;
#if TARGET_OS_IPHONE
    webView.scrollView.pinchGestureRecognizer.enabled = NO;
    webView.scrollView.bouncesZoom = NO;
    webView.scrollView.bounces = NO;
    webView.scrollView.alwaysBounceVertical = NO;
    webView.scrollView.alwaysBounceHorizontal = NO;
    webView.scrollView.showsVerticalScrollIndicator = NO;
    webView.scrollView.showsHorizontalScrollIndicator = NO;
#else
    webView.allowsMagnification = NO;
    webView.magnification = 1.0;
#endif
}

#if TARGET_OS_IPHONE
static BOOL ting_apply_ios_appearance(
    WKWebView *webView,
    UIViewController *controller,
    int dark,
    UIColor *bg
) {
    webView.backgroundColor = bg;
    webView.scrollView.backgroundColor = bg;
    UIWindow *window = webView.window;
    if (window == nil && controller != nil) {
        window = controller.view.window;
    }
    if (window == nil) {
        if (@available(iOS 13.0, *)) {
            for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
                if ([scene isKindOfClass:[UIWindowScene class]]) {
                    UIWindowScene *ws = (UIWindowScene *)scene;
                    for (UIWindow *w in ws.windows) {
                        if (w.isKeyWindow) {
                            window = w;
                            break;
                        }
                    }
                    if (window == nil && ws.windows.count > 0) {
                        window = ws.windows.firstObject;
                    }
                    if (window != nil) break;
                }
            }
        }
    }
    if (window != nil) {
        window.backgroundColor = bg;
        if (@available(iOS 13.0, *)) {
            window.overrideUserInterfaceStyle =
                dark ? UIUserInterfaceStyleDark : UIUserInterfaceStyleLight;
        }
    }
    UIViewController *root = controller ?: window.rootViewController;
    if (root != nil) {
        root.view.backgroundColor = bg;
        if (@available(iOS 13.0, *)) {
            root.overrideUserInterfaceStyle =
                dark ? UIUserInterfaceStyleDark : UIUserInterfaceStyleLight;
        }
        [root setNeedsStatusBarAppearanceUpdate];
    }
    if (window != nil && window.rootViewController != nil &&
        window.rootViewController != root) {
        window.rootViewController.view.backgroundColor = bg;
        if (@available(iOS 13.0, *)) {
            window.rootViewController.overrideUserInterfaceStyle =
                dark ? UIUserInterfaceStyleDark : UIUserInterfaceStyleLight;
        }
        [window.rootViewController setNeedsStatusBarAppearanceUpdate];
    }
    return window != nil;
}
#endif

// Synchronize native window chrome, background color (eliminating resize/rotation
// white flashes), keyboard style, and iOS status bar contrast with the active theme.
void ting_set_native_appearance(
    void *pointer,
    void *controllerPointer,
    int dark,
    unsigned char r,
    unsigned char g,
    unsigned char b
) {
    WKWebView *webView = (__bridge WKWebView *)pointer;
#if TARGET_OS_IPHONE
    UIViewController *controller =
        controllerPointer ? (__bridge UIViewController *)controllerPointer : nil;
    UIColor *bg = [UIColor colorWithRed:(CGFloat)r / 255.0
                                  green:(CGFloat)g / 255.0
                                   blue:(CGFloat)b / 255.0
                                  alpha:1.0];
    if (!ting_apply_ios_appearance(webView, controller, dark, bg)) {
        __weak WKWebView *weakWebView = webView;
        __weak UIViewController *weakController = controller;
        dispatch_after(
            dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.15 * NSEC_PER_SEC)),
            dispatch_get_main_queue(),
            ^{
                WKWebView *strongWebView = weakWebView;
                if (strongWebView != nil) {
                    ting_apply_ios_appearance(strongWebView, weakController, dark, bg);
                }
            }
        );
    }
#else
    (void)controllerPointer;
    NSColor *bg = [NSColor colorWithSRGBRed:(CGFloat)r / 255.0
                                      green:(CGFloat)g / 255.0
                                       blue:(CGFloat)b / 255.0
                                      alpha:1.0];
    NSAppearanceName name = dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua;
    NSWindow *window = webView.window;
    if (window != nil) {
        window.backgroundColor = bg;
        window.appearance = [NSAppearance appearanceNamed:name];
    } else {
        __weak WKWebView *weakWebView = webView;
        dispatch_async(dispatch_get_main_queue(), ^{
            NSWindow *w = weakWebView.window;
            if (w != nil) {
                w.backgroundColor = bg;
                w.appearance = [NSAppearance appearanceNamed:name];
            }
        });
    }
#endif
}

// Subtle native tactile feedback: Taptic Engine on iPhone, Force Touch detent on Mac.
void ting_trigger_haptic(int style) {
    dispatch_async(dispatch_get_main_queue(), ^{
#if TARGET_OS_IPHONE
        switch (style) {
            case 0: {
                static UISelectionFeedbackGenerator *sel = nil;
                if (!sel) sel = [[UISelectionFeedbackGenerator alloc] init];
                [sel selectionChanged];
                [sel prepare];
                break;
            }
            case 1: {
                static UIImpactFeedbackGenerator *light = nil;
                if (!light) {
                    light = [[UIImpactFeedbackGenerator alloc]
                        initWithStyle:UIImpactFeedbackStyleLight];
                }
                [light impactOccurred];
                [light prepare];
                break;
            }
            case 2: {
                static UIImpactFeedbackGenerator *medium = nil;
                if (!medium) {
                    medium = [[UIImpactFeedbackGenerator alloc]
                        initWithStyle:UIImpactFeedbackStyleMedium];
                }
                [medium impactOccurred];
                [medium prepare];
                break;
            }
            case 3: {
                static UINotificationFeedbackGenerator *notif = nil;
                if (!notif) notif = [[UINotificationFeedbackGenerator alloc] init];
                [notif notificationOccurred:UINotificationFeedbackTypeSuccess];
                [notif prepare];
                break;
            }
            case 4: {
                static UINotificationFeedbackGenerator *warn = nil;
                if (!warn) warn = [[UINotificationFeedbackGenerator alloc] init];
                [warn notificationOccurred:UINotificationFeedbackTypeWarning];
                [warn prepare];
                break;
            }
            default:
                break;
        }
#else
        if (style == 1 || style == 2 || style == 3) {
            [[NSHapticFeedbackManager defaultPerformer]
                performFeedbackPattern:NSHapticFeedbackPatternAlignment
                       performanceTime:NSHapticFeedbackPerformanceTimeDefault];
        }
#endif
    });
}
