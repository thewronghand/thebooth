package com.thewronghand.thebooth;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** 의견 보내기 폼을 폰의 브라우저로 연다. 웹뷰는 밖으로 나가지 못하므로 네이티브가 이 폼 주소만 넘긴다. */
@CapacitorPlugin(name = "Feedback")
public class FeedbackPlugin extends Plugin {

    static final String FORM = "https://docs.google.com/forms/d/e/1FAIpQLSeU3qKLKFf67TVZdQCmvcrl5QurbBH_WMpNrdo3fLl8rzxkCQ/viewform?";

    @PluginMethod
    public void system(PluginCall call) {
        PackageInfo view = WebView.getCurrentWebViewPackage();
        String os = "Android " + Build.VERSION.RELEASE + " · " + Build.MANUFACTURER + " " + Build.MODEL
            + (view == null ? "" : " · WebView " + view.versionName);
        try {
            String version = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName;
            call.resolve(new JSObject().put("version", version).put("os", os));
        } catch (PackageManager.NameNotFoundException missing) {
            call.reject("앱 버전을 읽지 못했습니다.");
        }
    }

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith(FORM)) {
            call.reject("열 수 없는 주소입니다.");
            return;
        }
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            call.resolve();
        } catch (ActivityNotFoundException none) {
            call.reject("브라우저가 없습니다.");
        }
    }
}
