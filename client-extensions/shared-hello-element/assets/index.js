class SharedHelloElement extends HTMLElement {
	connectedCallback() {
		this.innerHTML = `<p class="shared-hello-element">Hello from ${new URL(import.meta.url).host}</p>`;
	}
}

if (!customElements.get('shared-hello-element')) {
	customElements.define('shared-hello-element', SharedHelloElement);
}
