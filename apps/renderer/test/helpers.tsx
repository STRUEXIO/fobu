import { render } from "@testing-library/preact";
import { FormDefinition, type FormDefinitionInput } from "@fobu/schema";
import { FormApp } from "../src/components/FormApp";
import { LocalClient } from "../src/lib/client-local";

export function renderForm(input: FormDefinitionInput, extra: Partial<Parameters<typeof FormApp>[0]> = {}) {
  const def = FormDefinition.parse(input);
  const client = new LocalClient();
  const utils = render(<FormApp def={def} versionId="v1" client={client} draftKey={null} {...extra} />);
  return { ...utils, client, def };
}
