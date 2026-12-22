#import <Foundation/Foundation.h>

#define kPrefsDomain @"com.example.quietbadge"

static NSString *PrefsPath(void) {
    NSString *base = @"/var/jb";
    if (![[NSFileManager defaultManager] fileExistsAtPath:base]) {
        base = @"";
    }
    return [base stringByAppendingPathComponent:@"var/mobile/Library/Preferences/com.example.quietbadge.plist"];
}

BOOL QBEnabled(void) {
    NSDictionary *prefs = [NSDictionary dictionaryWithContentsOfFile:PrefsPath()];
    if (!prefs) {
        NSUserDefaults *d = [[NSUserDefaults alloc] initWithSuiteName:kPrefsDomain];
        return [d objectForKey:@"enabled"] ? [d boolForKey:@"enabled"] : YES;
    }
    return prefs[@"enabled"] ? [prefs[@"enabled"] boolValue] : YES;
}

void QBSetEnabled(BOOL on) {
    NSMutableDictionary *prefs = [NSMutableDictionary dictionaryWithContentsOfFile:PrefsPath()] ?: [NSMutableDictionary dictionary];
    prefs[@"enabled"] = @(on);
    [prefs writeToFile:PrefsPath() atomically:YES];
    CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFSTR("com.example.quietbadge/changed"), NULL, NULL, YES);
}
