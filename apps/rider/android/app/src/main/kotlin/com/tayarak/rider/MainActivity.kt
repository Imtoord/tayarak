package com.tayarak.rider

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/**
 * Notices on this phone (docs/production/PUSH.md). Android decides how loud a notice is by its channel, so the two
 * channels are made here at start, before any push can arrive. Firebase shows a push only while the app is closed or
 * behind another one; [show] shows the same notice while the app is in front.
 */
class MainActivity : FlutterActivity() {
    private val notices get() = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    override fun onCreate(savedInstanceState: Bundle?) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            notices.createNotificationChannel(
                NotificationChannel("tayarak_chat", "رسايل الطلبات", NotificationManager.IMPORTANCE_HIGH),
            )
            notices.createNotificationChannel(
                NotificationChannel("tayarak_orders", "تحديثات الطلبات", NotificationManager.IMPORTANCE_HIGH),
            )
        }
        super.onCreate(savedInstanceState)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        // The phone's share sheet, for a chat message (packages/tayarak_api/lib/message_text.dart).
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "tayarak/share").setMethodCallHandler { call, result ->
            if (call.method == "text") {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, call.arguments as String)
                startActivity(Intent.createChooser(send, null))
                result.success(null)
            } else {
                result.notImplemented()
            }
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "tayarak/notices").setMethodCallHandler { call, result ->
            when (call.method) {
                "enabled" -> result.success(Build.VERSION.SDK_INT < Build.VERSION_CODES.N || notices.areNotificationsEnabled())
                "openSettings" -> {
                    openSettings()
                    result.success(null)
                }
                "show" -> {
                    show(
                        call.argument<String>("title") ?: "",
                        call.argument<String>("channel") ?: "tayarak_orders",
                        call.argument<String>("tag") ?: "",
                        call.argument<String>("messageId"),
                    )
                    result.success(null)
                }
                // The trip's map is on screen: a phone on the handlebar stays lit while the Rider rides by it.
                "keepScreenOn" -> {
                    val flag = android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                    if (call.arguments == true) window.addFlags(flag) else window.clearFlags(flag)
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun openSettings() {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", packageName, null))
        }
        startActivity(intent)
    }

    private fun show(title: String, channel: String, tag: String, messageId: String?) {
        // Firebase finds the push again by this id, so a tap reaches Dart the same way as one on its own notice.
        val open = Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra("google.message_id", messageId)
        val tap = PendingIntent.getActivity(this, tag.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        @Suppress("DEPRECATION")
        val notice = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            android.app.Notification.Builder(this, channel)
        } else {
            android.app.Notification.Builder(this)
                .setPriority(android.app.Notification.PRIORITY_HIGH)
                .setDefaults(android.app.Notification.DEFAULT_ALL)
        }
        notices.notify(tag, 0, notice.setSmallIcon(applicationInfo.icon).setContentTitle(title).setContentIntent(tap).setAutoCancel(true).build())
    }
}
