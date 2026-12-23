using System.IO;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows;
using Verti.Assistant;
using Verti.Desktop;
using Verti.Native;
using Verti.Services;

namespace Verti;

/// <summary>The voice assistant's part of the window: its hotkey, its messages with the page, its settings.</summary>
public partial class MainWindow
{
    private const int HotkeyAssistant = 2;
    private static readonly Regex ToolName = new("^[a-z][a-z0-9_]{1,63}$");
    private AssistantService? _assistant;

    private void InitAssistant()
    {
        if (_assistant is null) return;
        if (_settings.AssistantOn && Hotkey.IsValid(_settings.AssistantHotkeyModifiers, _settings.AssistantHotkeyKey)
            && !RegisterAssistantHotkey(_settings.AssistantHotkeyModifiers, _settings.AssistantHotkeyKey))
            HotkeyRefused(Hotkey.Text(_settings.AssistantHotkeyModifiers, _settings.AssistantHotkeyKey), Strings.T("Assistant"));
        _assistant.UpdateWakeWord();
    }

    /// <summary>True while the assistant's hotkey can't be had at all: the page says so in Settings.</summary>
    private bool _assistantHotkeyRefused;

    private bool RegisterAssistantHotkey(uint modifiers, uint key)
    {
        var ok = TakeHotkey(HotkeyAssistant, modifiers, key, () => _assistant?.ToggleListening());
        _assistantHotkeyRefused = !ok;
        return ok;
    }

    private Microsoft.Web.WebView2.Core.CoreWebView2Environment? _env;
    private AssistantFloat? _float;

    /// <summary>What the assistant tells the page; the microphone's level also goes to the panel above other windows.</summary>
    private void PostAssistant(string type, object? payload)
    {
        Post(type, payload);
        if (type == "assistantLevel" && payload is not null) _float?.Level(payload);
    }

    /// <summary>
    /// The page's panel changed (`assistantPanel`): while Verti is wallpaper and the panel is open, the same panel
    /// shows in a small window above the other windows, exactly over it (<see cref="AssistantFloat"/>).
    /// </summary>
    private void ShowFloat(JsonElement panel)
    {
        var raw = panel.ValueKind == JsonValueKind.Object ? panel.GetRawText() : "";
        if (_editMode || _env is null || raw.Length is 0 or > 60_000 || AssistantFloat.Place(panel, _monitor) is not { } place)
        {
            _float?.HidePanel();
            return;
        }
        _float ??= new AssistantFloat((name, text) => Post("assistantPanelAction", new { name, text }));
        _float.ShowPanel(place, raw, _env, Strings.Language, Web.ZoomFactor, ThemeBackground());
    }

    /// <summary>The assistant's settings as the page sees them (`settings.assistant`); keys only as "one is saved".</summary>
    private object AssistantSettings() => new
    {
        on = _settings.AssistantOn,
        hotkey = Hotkey.Text(_settings.AssistantHotkeyModifiers, _settings.AssistantHotkeyKey),
        hotkeyModifiers = _settings.AssistantHotkeyModifiers,
        hotkeyKey = _settings.AssistantHotkeyKey,
        hotkeyRefused = _settings.AssistantOn && _assistantHotkeyRefused,
        speech = _settings.AssistantSpeech,
        wake = _settings.AssistantWake,
        wakeModel = _settings.AssistantWakeModel,
        voice = _settings.AssistantVoice,
        voiceEngine = _settings.AssistantVoiceEngine,
        voiceTr = _settings.AssistantVoiceTr,
        voiceEn = _settings.AssistantVoiceEn,
        backend = _settings.AssistantBackend is "server" or "claude" ? _settings.AssistantBackend : "none",
        serverUrl = _settings.AssistantServerUrl,
        serverModel = _settings.AssistantServerModel,
        claudeModel = _settings.AssistantClaudeModel,
        keys = ApiKeys.Providers.ToDictionary(p => p, ApiKeys.Has),
    };

    /// <summary>Swaps the assistant's hotkey (or turns it off with the assistant); if Windows refuses the new one, the old one stays.</summary>
    private string? SetAssistantHotkey(uint modifiers, uint key)
    {
        if (!Hotkey.IsValid(modifiers, key)) return Strings.T("Use Ctrl, Alt, Shift or Win with a letter, digit or F1–F12.");
        if (modifiers == _settings.HotkeyModifiers && key == _settings.HotkeyKey) return Strings.T("That is the layout shortcut.");
        ReleaseHotkey(HotkeyAssistant);
        if (!_settings.AssistantOn || RegisterAssistantHotkey(modifiers, key))
        {
            (_settings.AssistantHotkeyModifiers, _settings.AssistantHotkeyKey) = (modifiers, key);
            SettingsStore.Save(_settings);
            return null;
        }
        RegisterAssistantHotkey(_settings.AssistantHotkeyModifiers, _settings.AssistantHotkeyKey);
        return Strings.T("{0} is taken by Windows or another app.", Hotkey.Text(modifiers, key));
    }

    /// <summary>The assistant's messages from the page; false when `type` isn't one of them.</summary>
    private bool OnAssistantMessage(string? type, JsonElement data)
    {
        if (_assistant is null) return false;
        static string? Str(JsonElement d, string name, int max) =>
            d.ValueKind == JsonValueKind.Object && d.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && v.GetString()!.Length <= max ? v.GetString() : null;
        switch (type)
        {
            case "assistantListen":
                _assistant.ToggleListening();
                return true;

            case "assistantPanel":
                ShowFloat(data);
                return true;

            case "assistantPrepare": // the owner started typing a request: load the models meanwhile
                _assistant.Prepare();
                return true;

            case "assistantCancel":
                _assistant.Cancel();
                return true;

            case "assistantAsk":
                if (Str(data, "text", 1000)?.Trim() is { Length: > 0 } text && ParseTools(data) is { } tools)
                    _assistant.Ask(text, tools, Str(data, "context", 4000) ?? "");
                else DebugLog.Write("rejected an invalid assistant request from the UI");
                return true;

            case "assistantNewChat":
                _assistant.NewChat();
                return true;

            case "getAssistantChat":
                _assistant.SendChat();
                return true;

            case "assistantResult":
                if (Str(data, "id", 20) is { } id && data.TryGetProperty("result", out var result) && result.GetRawText() is { Length: <= 120_000 } json) // up to a built card's code (my_card_code)
                    _assistant.ToolResult(id, json);
                return true;

            case "findEvents": // the assistant's calendar actions: events without changing what the calendar shows
                if (Str(data, "id", 20) is { } findId && EventStore.TryParseRange(data, out var from, out var to))
                    Post("foundEvents", new { id = findId, items = _events.Range(from, to) });
                return true;

            case "assistantDownload":
                _assistant.DownloadNeeded();
                _assistant.SendModels();
                return true;

            case "assistantStopDownload":
                if (Str(data, "id", 40) is { } modelId) _assistant.StopDownload(modelId);
                return true;

            case "getAssistantModels":
                _assistant.SendModels();
                return true;

            case "assistantKey":
                if (Str(data, "provider", 20) is { } provider && ApiKeys.Providers.Contains(provider) && Str(data, "key", 500) is { } key)
                {
                    ApiKeys.Set(provider, key);
                    Post("settings", SettingsMessage());
                }
                return true;

            case "setAssistantHotkey":
                if (data.ValueKind == JsonValueKind.Object && data.TryGetProperty("modifiers", out var mods) && mods.TryGetUInt32(out var m)
                    && data.TryGetProperty("key", out var vk) && vk.TryGetUInt32(out var k))
                {
                    Post("assistantHotkey", new { error = SetAssistantHotkey(m, k) });
                    Post("settings", SettingsMessage());
                }
                return true;

            case "assistantTest":
                _assistant.Test();
                return true;

            case "pickWakeModel":
            {
                var dialog = new Microsoft.Win32.OpenFileDialog
                {
                    Title = Strings.T("Choose a wake word model"),
                    Filter = Strings.T("openWakeWord model") + "|*.onnx",
                    InitialDirectory = ModelFiles.Dir,
                };
                if (dialog.ShowDialog(this) != true) return true;
                (_settings.AssistantWakeModel, _settings.AssistantWake) = (dialog.FileName, "custom");
                SettingsStore.Save(_settings);
                _assistant.UpdateWakeWord();
                _assistant.SendModels();
                Post("settings", SettingsMessage());
                return true;
            }

            case "saveAssistant" when data.ValueKind == JsonValueKind.Object:
            {
                bool? Flag(string name) => data.TryGetProperty(name, out var f) && f.ValueKind is JsonValueKind.True or JsonValueKind.False ? f.GetBoolean() : null;
                if (Flag("on") is { } on && on != _settings.AssistantOn)
                {
                    _settings.AssistantOn = on;
                    if (on) RegisterAssistantHotkey(_settings.AssistantHotkeyModifiers, _settings.AssistantHotkeyKey);
                    else { ReleaseHotkey(HotkeyAssistant); _assistantHotkeyRefused = false; _assistant.Cancel(); }
                }
                if (Flag("voice") is { } voice) _settings.AssistantVoice = voice;
                if (Str(data, "voiceEngine", 10) is ("piper" or "windows") and var engine) _settings.AssistantVoiceEngine = engine;
                if (Str(data, "voiceTr", 20) is { } voiceTr && ModelFiles.VoicesTr.Any(v => v.Id == $"voice-tr-{voiceTr}")) _settings.AssistantVoiceTr = voiceTr;
                if (Str(data, "voiceEn", 20) is { } voiceEn && ModelFiles.VoicesEn.Any(v => v.Id == $"voice-en-{voiceEn}")) _settings.AssistantVoiceEn = voiceEn;
                if (Str(data, "speech", 10) is "auto" or "en" or "tr") _settings.AssistantSpeech = Str(data, "speech", 10)!;
                if (Str(data, "wake", 10) is ("off" or "verti" or "jarvis" or "custom") and var wake && (wake != "custom" || File.Exists(_settings.AssistantWakeModel)))
                    _settings.AssistantWake = wake;
                if (Str(data, "backend", 10) is ("none" or "server" or "claude") and var backend) _settings.AssistantBackend = backend;
                // An address the owner types or a service picked from the list; only http(s), as it is where requests
                // (and the key) go. The key was saved for the server it was typed for: another one must not get it.
                if (Str(data, "serverUrl", 300)?.Trim() is { } url && (url.Length == 0 || Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme is "http" or "https"))
                {
                    if (_settings.AssistantServerUrl.Length > 0 && !ApiKeys.SameServer(_settings.AssistantServerUrl, url)) ApiKeys.Set("openai", "");
                    _settings.AssistantServerUrl = url;
                }
                if (Str(data, "serverModel", 200)?.Trim() is { } serverModel) _settings.AssistantServerModel = serverModel;
                if (Str(data, "claudeModel", 100)?.Trim() is { Length: > 0 } claudeModel && Regex.IsMatch(claudeModel, "^[a-z0-9.-]+$")) _settings.AssistantClaudeModel = claudeModel;
                SettingsStore.Save(_settings);
                _assistant.UpdateWakeWord();
                _assistant.SendModels();
                Post("settings", SettingsMessage());
                return true;
            }
        }
        return false;
    }

    /// <summary>
    /// The cards' actions sent with a request: up to 100, each a lowercase name, a description of up to 1,000 chars and
    /// a JSON Schema object. They only describe what the page may be asked to do: the page runs each one itself, with
    /// the same checks as the card's buttons. Null when anything is off.
    /// </summary>
    internal static List<ToolSpec>? ParseTools(JsonElement data)
    {
        if (!data.TryGetProperty("tools", out var tools) || tools.ValueKind != JsonValueKind.Array || tools.GetArrayLength() > 100) return null;
        var list = new List<ToolSpec>();
        foreach (var t in tools.EnumerateArray())
        {
            if (t.ValueKind != JsonValueKind.Object
                || !t.TryGetProperty("name", out var n) || n.ValueKind != JsonValueKind.String || !ToolName.IsMatch(n.GetString()!)
                || !t.TryGetProperty("description", out var d) || d.ValueKind != JsonValueKind.String || d.GetString()!.Length > 1000
                || !t.TryGetProperty("parameters", out var p) || p.ValueKind != JsonValueKind.Object || p.GetRawText().Length > 8000
                || list.Exists(x => x.Name == n.GetString())) return null;
            list.Add(new ToolSpec(n.GetString()!, d.GetString()!, p.Clone()));
        }
        return list;
    }
}
