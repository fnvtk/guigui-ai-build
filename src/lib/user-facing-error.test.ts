import { describe, expect, it } from "vitest";
import { localizeUserFacingError } from "./user-facing-error";

describe("localizeUserFacingError", () => {
  it("translates MCP startup failures", () => {
    expect(localizeUserFacingError("MCP server could not start; check its command and installation")).toContain("MCP 服务启动失败");
  });
  it("translates uncertain timeouts without suggesting blind retry", () => {
    expect(localizeUserFacingError("MCP request timed out; execution outcome may be uncertain")).toContain("执行结果可能未知");
  });
  it("translates MCP transport uncertainty", () => {
    expect(localizeUserFacingError("MCP transport failed; execution outcome may be uncertain")).toContain("执行结果可能未知");
    expect(localizeUserFacingError("MCP tool returned invalid content; execution outcome may be uncertain")).toContain("无效内容");
  });
  it("translates startup timeouts without implying that a tool ran", () => {
    expect(localizeUserFacingError("MCP server startup timed out; no tool operation was dispatched")).toContain("尚未执行工具操作");
  });
  it("translates coordination failures", () => {
    expect(localizeUserFacingError("agents_coordinate_bots failed")).toContain("机器人协作分派未确认成功");
    expect(localizeUserFacingError('No bot with id or name "Nobody" — call list_bots and copy the exact id from the result.'))
      .toBe("没有找到指定队友。请从可联系的队友列表中选择准确对象。");
    expect(localizeUserFacingError('2 reachable teammates are named "Alex" — call list_bots and use the id of the one you mean'))
      .toBe("存在多个同名队友，无法确定派给谁。请从可联系的队友列表中选择准确对象。");
  });
  it("translates missing API key setup guidance", () => {
    expect(localizeUserFacingError("No API key — open Settings → API keys.")).toBe("未设置 API 密钥，请打开“设置 → API 密钥”完成配置。");
    expect(localizeUserFacingError("No SimpleAPI API key — open Settings → API keys.")).toContain("配置SimpleAPI");
  });
  it("translates upstream 503 failures without hiding the cause", () => {
    expect(localizeUserFacingError("upstream HTTP 503: Service temporarily unavailable")).toContain("上游 AI 服务暂时不可用（503）");
  });

  it("translates empty provider responses and legacy product branding", () => {
    expect(localizeUserFacingError("Failed after one automatic retry: provider returned an empty response")).toContain("模型服务返回空响应");
    expect(localizeUserFacingError("OpenMausBot can't use this computer yet — make sure OpenMausBot has the permissions it asks for, then restart it")).toContain("乖乖AI");
    expect(localizeUserFacingError("OpenMausBot can't use this computer yet — make sure OpenMausBot has the permissions it asks for, then restart it")).not.toContain("OpenMausBot");
  });
  it("translates retry envelopes and screen-panel guidance", () => {
    expect(localizeUserFacingError("Failed after one automatic retry: 乖乖AI can't use this computer yet — check")).toContain("自动重试一次后仍未完成");
    expect(localizeUserFacingError("Check it in the Screen panel.")).toBe("请在“屏幕”面板中检查。");
    expect(localizeUserFacingError("Navigation failed: net::ERR_SOCKS_CONNECTION_FAILED"))
      .toBe("内置浏览器无法连接代理服务，当前不能打开网页。请先检查虚拟机网络和代理服务状态，恢复连接后再继续原任务。");
  });

  it("translates routine and coordination tool failures", () => {
    const zh = localizeUserFacingError("Stopped because the tool calls “agents_session_search” and “agents_trigger_info” failed.");
    expect(zh).toContain("历史对话查询");
    expect(zh).toContain("定时任务查询");
    expect(zh).toContain("任务已停止");
    expect(localizeUserFacingError("MCP request failed; inspect the configured integration")).toContain("检查已配置的插件连接");
    expect(localizeUserFacingError("Grok is not signed in to your grok.com account — choose Sign in to Grok in engine setup")).toBe("Grok 尚未登录 grok.com 账号，请在模型设置中选择“登录 Grok”。");
    expect(localizeUserFacingError("Failed after one automatic retry: provider returned a streaming completion error: Concurrency limit exceeded for account, please retry later")).toContain("并发请求已达到服务限制");
    expect(localizeUserFacingError("provider returned a streaming completion error: Concurrency limit exceeded for user, please retry later")).toContain("请勿重复点击");
    expect(localizeUserFacingError("OpenMausBot restarted while this routine was running")).toBe("乖乖AI在任务执行期间重启，任务未完成，请重新运行。");
  });

  it("translates the tool-failure card without guessing a credential workflow", () => {
    const secret = "sk-test-1234567890abcdef";
    const zh = localizeUserFacingError(`Stopped because the tool call “fangshitong_source_read_text_file” failed. API key: ${secret}. The bot's reply isn't proof the work was done; the failed step shows the error.`);
    expect(zh).toContain("当前步骤尚未完成");
    expect(zh).toContain("失败步骤：“房市通数据工具” 调用失败");
    expect(zh).not.toContain("机器人回复不能作为工作已完成的证明");
    expect(zh).toContain("请按失败信息处理后再继续");
    expect(zh).not.toContain("执行凭据");
    expect(zh).not.toContain("登录卡片");
    expect(zh).toContain("避免重复提交");
    expect(zh).not.toContain(secret);
    expect(zh).toContain("redacted");
  });
});
