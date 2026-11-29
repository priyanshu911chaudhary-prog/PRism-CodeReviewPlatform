import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const directory = join(process.cwd(), "src", "__fixtures__", "polar");
export const captures = (existsSync(directory) ? readdirSync(directory) : [])
  .filter((file) => file.endsWith(".json"))
  .sort()
  .map((file) => {
    const raw = readFileSync(join(directory, file), "utf8");
    const payload = JSON.parse(raw) as {
      type: string;
      timestamp: string;
      data: {
        id: string;
        customer_id?: string;
        product_id?: string;
        external_id?: string;
      };
    };
    if (
      !payload.type ||
      !payload.data?.id ||
      !Number.isFinite(Date.parse(payload.timestamp))
    )
      throw new Error("Invalid Polar capture: " + file);
    return { file, raw, payload };
  });
