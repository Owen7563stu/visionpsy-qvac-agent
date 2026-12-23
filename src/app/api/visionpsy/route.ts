import { NextResponse } from "next/server";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      baseUrl?: string;
      imageBase64?: string;
      prompt?: string;
    };

    const rawBase = (body.baseUrl || "http://127.0.0.1:18080/v1").replace(/\/+$/, "");
    const parsedUrl = new URL(rawBase);

    // Restrict browser-triggered probing strictly to loopback interfaces so the hosted
    // workbench can never be misused as an open SSRF relay.
    if (!["127.0.0.1", "localhost", "::1"].includes(parsedUrl.hostname)) {
      return NextResponse.json(
        { error: "Only local loopback llama-server endpoints (127.0.0.1 / localhost) are permitted." },
        { status: 400 }
      );
    }

    if (!body.imageBase64 || !body.prompt) {
      return NextResponse.json(
        { error: "Both imageBase64 and prompt are required." },
        { status: 400 }
      );
    }

    const started = performance.now();
    const upstream = await fetch(`${rawBase}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "VisionPsy2-850M",
        temperature: 0,
        max_tokens: 240,
        chat_template_kwargs: { enable_thinking: false },
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image_url",
                image_url: {
                  url: body.imageBase64.startsWith("data:")
                    ? body.imageBase64
                    : `data:image/png;base64,${body.imageBase64}`,
                },
              },
              { type: "text", text: body.prompt },
            ],
          },
        ],
      }),
    });

    if (!upstream.ok) {
      const text = await upstream.text();
      return NextResponse.json(
        { error: `Local llama-server returned HTTP ${upstream.status}: ${text.slice(0, 200)}` },
        { status: 502 }
      );
    }

    const data = await upstream.json();
    const latencyMs = Math.round(performance.now() - started);
    return NextResponse.json({
      ok: true,
      latencyMs,
      output: data?.choices?.[0]?.message?.content ?? "",
      usage: data?.usage ?? null,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? `Could not reach local llama-server: ${err.message}`
            : "Local llama-server unreachable",
      },
      { status: 502 }
    );
  }
}
